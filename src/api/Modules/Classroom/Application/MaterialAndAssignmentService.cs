using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Modules.Classroom.Domain;
using Modules.Classroom.Infrastructure;
using Npgsql;
using Shared.Kernel.Authorization;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Interactions;
using Shared.Kernel.Results;

namespace Modules.Classroom.Application;

public sealed record PresignUploadRequest(
    Guid ClassId,
    string Purpose,
    string FileName,
    string ContentType,
    long FileSizeBytes,
    Guid? AssignmentId = null,
    Guid? QuestionId = null);
public sealed record SuggestMaterialTopicsRequest(string MaterialTitle, string? MaterialDescription);
public sealed record EditMaterialRequest(string Title, string? Description, string? ExternalUrl);
public sealed record CreateMaterialRequest(string Title, string? Description, string MaterialType, string? StorageKey, string? ExternalUrl, string? MimeType, List<Guid>? TopicIds);

public sealed record TopicWeightInput(Guid TopicId, decimal Weight);
public sealed record CreateAssignmentRequest(
    string Title,
    string? Instructions,
    decimal MaxScore,
    DateTimeOffset? OpenAt,
    DateTimeOffset? DueAt,
    DateTimeOffset? CloseAt,
    bool? AllowLate,
    List<TopicWeightInput>? Topics,
    string? Description = null,
    bool? ShowCorrectAnswers = null,
    string? PublishGradesPolicy = null,
    string? Status = null,
    string? AssignmentType = null,
    bool ShuffleQuestions = false,
    bool ShuffleOptions = false,
    bool RequireFileSubmission = false,
    List<string>? AllowedFileExtensions = null,
    int? MaxFileSizeMb = null,
    int? DurationMinutes = null,
    int? MaxAttempts = null,
    bool? ShowAnswersAfterSubmit = null,
    string? SelectionMode = null,
    List<HomeworkQuizQuestionInput>? Questions = null);

public sealed record UpdateAssignmentRequest(
    string Title,
    string? Instructions,
    decimal MaxScore,
    DateTimeOffset? OpenAt,
    DateTimeOffset? DueAt,
    DateTimeOffset? CloseAt,
    bool? AllowLate,
    string Status,
    int RowVersion,
    string? Description = null,
    bool? ShowCorrectAnswers = null,
    string? PublishGradesPolicy = null,
    List<TopicWeightInput>? Topics = null,
    string? AssignmentType = null,
    bool? ShuffleQuestions = null,
    bool? ShuffleOptions = null,
    bool? RequireFileSubmission = null,
    List<string>? AllowedFileExtensions = null,
    int? MaxFileSizeMb = null,
    int? DurationMinutes = null,
    int? MaxAttempts = null,
    bool? ShowAnswersAfterSubmit = null);

public sealed record SubmitAssignmentRequest(string? TextContent, string? AttachmentKey, string? AttachmentMime);
public sealed record GradeSubmissionRequest(decimal? Score, string? Feedback, bool? PublishGrades = null);

internal sealed partial class MaterialAndAssignmentService(
    ClassroomDbContext db,
    IObjectStorageService storage,
    IClassMembershipChecker membershipChecker,
    IBackgroundJobClient backgroundJobs,
    IAuditLogger auditLogger,
    IAiAnalysisDispatcher aiDispatcher,
    IQuestionBankSnapshotReader questionBankReader,
    IHomeworkQuizSyncService homeworkQuizSync,
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    INotificationSender notifications,
    ILogger<MaterialAndAssignmentService> logger)
{
    private const long MaxMaterialBytes = 50L * 1024 * 1024;
    private const long MaxSubmissionBytes = 20L * 1024 * 1024;

    private static readonly HashSet<string> AllowedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        "pdf", "docx", "pptx", "xlsx", "png", "jpg", "jpeg", "webp", "mp4", "mp3", "wav", "m4a", "ogg"
    };

    private static readonly HashSet<string> AllowedVideoHosts = new(StringComparer.OrdinalIgnoreCase)
    {
        "youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "vimeo.com", "player.vimeo.com"
    };

    public async Task<PresignedUploadResult> PresignUploadAsync(
        Guid userId,
        bool isAdmin,
        PresignUploadRequest req,
        CancellationToken ct)
    {
        var purpose = req.Purpose.Trim().ToUpperInvariant();
        if (purpose is not ("MATERIAL" or "SUBMISSION"))
            throw new BadRequestException("purpose must be MATERIAL or SUBMISSION.");

        if (await membershipChecker.IsClassArchivedAsync(ClassResourceType.Class, req.ClassId, null, ct))
            throw new ConflictException("Class is archived and read-only.", ErrorCode.ClassArchived);

        if (!isAdmin)
        {
            var allowedRoles = purpose == "MATERIAL"
                ? new[] { ClassRoles.Teacher }
                : new[] { ClassRoles.Student };

            var hasAccess = await membershipChecker.HasActiveClassRoleAsync(
                userId, ClassResourceType.Class, req.ClassId, null, allowedRoles, ct);

            if (!hasAccess)
                throw new ForbiddenException();
        }

        List<string>? targetAllowedExtensions = null;
        int? targetMaxMb = null;
        var hasScopedRule = false;

        if (purpose == "SUBMISSION")
        {
            if (req.QuestionId.HasValue)
            {
                var aq = await db.AssignmentQuestions.AsNoTracking()
                    .Where(q => q.Id == req.QuestionId.Value && q.IsActive)
                    .Select(q => new { q.InteractionType, q.InteractionConfig })
                    .FirstOrDefaultAsync(ct);
                if (aq is not null)
                {
                    var cfg = QuestionInteractionSupport.ParseEssayUploadConfig(aq.InteractionConfig);
                    targetAllowedExtensions = cfg.AllowedExtensions;
                    targetMaxMb = cfg.MaxFileSizeMb;
                    hasScopedRule = (targetAllowedExtensions is { Count: > 0 }) || targetMaxMb.HasValue;
                }
                else
                {
                    var conn = (NpgsqlConnection)db.Database.GetDbConnection();
                    if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
                    var snapCfg = await conn.QueryFirstOrDefaultAsync<(string? InteractionType, string? InteractionConfig)>(
                        new CommandDefinition(
                            "SELECT interaction_type AS InteractionType, interaction_config::text AS InteractionConfig FROM attempt_question_snapshots WHERE id = @Id LIMIT 1;",
                            new { Id = req.QuestionId.Value },
                            cancellationToken: ct));
                    if (!string.IsNullOrWhiteSpace(snapCfg.InteractionConfig))
                    {
                        var cfg = QuestionInteractionSupport.ParseEssayUploadConfig(snapCfg.InteractionConfig);
                        targetAllowedExtensions = cfg.AllowedExtensions;
                        targetMaxMb = cfg.MaxFileSizeMb;
                        hasScopedRule = (targetAllowedExtensions is { Count: > 0 }) || targetMaxMb.HasValue;
                    }
                }
            }
            else if (req.AssignmentId.HasValue)
            {
                var asg = await db.Assignments.AsNoTracking()
                    .Where(a => a.Id == req.AssignmentId.Value && a.IsActive)
                    .FirstOrDefaultAsync(ct);
                if (asg is not null)
                {
                    targetAllowedExtensions = asg.AllowedFileExtensionsList;
                    targetMaxMb = asg.MaxFileSizeMb;
                    hasScopedRule = asg.RequireFileSubmission || targetAllowedExtensions.Count > 0 || targetMaxMb.HasValue;
                }
            }
        }

        FileFormatValidator.ValidateMetadata(
            req.FileName,
            req.FileSizeBytes,
            targetAllowedExtensions,
            targetMaxMb,
            req.ContentType,
            isMaterialDefault: purpose == "MATERIAL" || !hasScopedRule);

        var ext = Path.GetExtension(req.FileName).TrimStart('.').ToLowerInvariant();
        var maxBytes = targetMaxMb is > 0 and <= 50
            ? targetMaxMb.Value * 1024L * 1024L
            : (purpose == "MATERIAL" ? MaxMaterialBytes : MaxSubmissionBytes);

        var objectKey = $"uploads/{req.ClassId}/{purpose.ToLowerInvariant()}/{Guid.NewGuid():N}.{ext}";
        if (purpose == "SUBMISSION")
        {
            var stem = System.Text.RegularExpressions.Regex.Replace(
                Path.GetFileNameWithoutExtension(req.FileName), @"[^\p{L}\p{N} _-]", "_");
            objectKey = $"uploads/{req.ClassId}/submission/{Guid.NewGuid():N}-{stem[..Math.Min(stem.Length, 100)]}.{ext}";
        }
        return await storage.CreatePresignedUploadUrlAsync(objectKey, req.ContentType, maxBytes, TimeSpan.FromMinutes(5), ct);
    }

    public async Task<Material> CreateMaterialAsync(Guid classId, Guid teacherId, CreateMaterialRequest req, CancellationToken ct)
    {
        var matType = req.MaterialType.Trim().ToUpperInvariant();
        if (matType is not ("PDF" or "VIDEO" or "LINK" or "MARKDOWN" or "FILE"))
            throw new BadRequestException("Invalid material_type.");

        if (!string.IsNullOrWhiteSpace(req.ExternalUrl))
        {
            if (!Uri.TryCreate(req.ExternalUrl, UriKind.Absolute, out var uri) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            {
                throw new BusinessRuleException("External URL must use http or https.");
            }

            if (matType == "VIDEO" && !AllowedVideoHosts.Contains(uri.Host))
            {
                throw new BusinessRuleException("Video embed URL must be from YouTube or Vimeo.");
            }
        }

        long? fileSize = null;
        string? mimeType = req.MimeType;
        var scanStatus = "CLEAN";

        if (!string.IsNullOrWhiteSpace(req.StorageKey))
        {
            var head = await storage.HeadObjectAsync(req.StorageKey, ct);
            if (!head.Exists)
                throw new BadRequestException("Uploaded object not found in storage.");
            if (head.ContentLength <= 0 || head.ContentLength > MaxMaterialBytes)
            {
                await storage.DeleteObjectAsync(req.StorageKey, ct);
                throw new BadRequestException("Material exceeds 50 MB limit.");
            }

            fileSize = head.ContentLength;
            mimeType ??= head.ContentType;
            scanStatus = "PENDING";
        }

        var mat = new Material
        {
            ClassId = classId,
            UploadedBy = teacherId,
            Title = req.Title.Trim(),
            Description = req.Description?.Trim(),
            MaterialType = matType,
            StorageKey = req.StorageKey,
            ExternalUrl = req.ExternalUrl,
            MimeType = mimeType,
            FileSizeBytes = fileSize,
            ScanStatus = scanStatus,
            IsPublished = true,
            IsActive = true
        };
        db.Materials.Add(mat);

        if (req.TopicIds is { Count: > 0 })
        {
            foreach (var tid in req.TopicIds.Distinct())
            {
                db.MaterialTopics.Add(new MaterialTopic { MaterialId = mat.Id, TopicId = tid });
            }
        }

        await db.SaveClassWriteAsync(teacherId, mat.ClassId, "MATERIAL_CREATED", "MATERIAL", mat.Id, ct);

        if (scanStatus == "PENDING")
        {
            backgroundJobs.Enqueue<MagicBytesScanJob>(j => j.ScanMaterialAsync(mat.Id));
        }

        return mat;
    }

    public async Task<Material> ChangeMaterialAsync(Guid materialId, Guid actorId, string action,
        EditMaterialRequest? edit, CancellationToken ct)
    {
        var material = await db.Materials.SingleOrDefaultAsync(m => m.Id == materialId && m.IsActive, ct)
            ?? throw new NotFoundException("Không tìm thấy học liệu.");
        switch (action)
        {
            case "MATERIAL_UPDATED" when edit is not null:
                if (string.IsNullOrWhiteSpace(edit.Title) || edit.Title.Trim().Length > 255)
                    throw new BadRequestException("Tên học liệu phải có từ 1 đến 255 ký tự.");
                if (edit.ExternalUrl is not null)
                {
                    if (material.StorageKey is not null || edit.ExternalUrl.Length > 1024 ||
                        !Uri.TryCreate(edit.ExternalUrl.Trim(), UriKind.Absolute, out var uri) ||
                        (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) ||
                        (material.MaterialType == "VIDEO" && !AllowedVideoHosts.Contains(uri.Host)))
                        throw new BadRequestException("Liên kết học liệu không hợp lệ.");
                    material.ExternalUrl = edit.ExternalUrl.Trim();
                }
                material.Title = edit.Title.Trim();
                material.Description = edit.Description?.Trim();
                break;
            case "MATERIAL_REVOKED":
                material.IsPublished = false;
                break;
            case "MATERIAL_PUBLISHED":
                material.IsPublished = true;
                break;
            case "MATERIAL_DELETED":
                material.IsActive = false;
                break;
            default:
                throw new BadRequestException("Thao tác không hợp lệ.");
        }
        material.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveClassWriteAsync(actorId, material.ClassId, action, "MATERIAL", material.Id, ct);
        return material;
    }

    public async Task<object> GetMaterialDownloadUrlAsync(Guid materialId, bool educator, CancellationToken ct)
    {
        var mat = await db.Materials.AsNoTracking().FirstOrDefaultAsync(m => m.Id == materialId && m.IsActive && (educator || m.IsPublished), ct)
                  ?? throw new NotFoundException("Material not found.");

        if (mat.ScanStatus != "CLEAN")
            throw new BusinessRuleException(mat.ScanStatus == "PENDING"
                ? "Đang kiểm tra an toàn." : "Tệp bị từ chối do không đạt kiểm tra an toàn.");

        if (string.IsNullOrWhiteSpace(mat.StorageKey))
            return new { downloadUrl = mat.ExternalUrl };

        var url = await storage.CreatePresignedDownloadUrlAsync(mat.StorageKey, TimeSpan.FromMinutes(10), ct);
        return new { downloadUrl = url, expiresInSeconds = 600 };
    }

    public async Task<object> SuggestMaterialTopicsAsync(Guid classId, SuggestMaterialTopicsRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.MaterialTitle))
            throw new BadRequestException("Vui lòng nhập tiêu đề học liệu.");

        var cls = await db.Classes.AsNoTracking().FirstOrDefaultAsync(c => c.Id == classId, ct)
                  ?? throw new NotFoundException("Class not found.");
        var subject = await db.Subjects.AsNoTracking().FirstOrDefaultAsync(s => s.Id == cls.SubjectId, ct)
                      ?? throw new NotFoundException("Subject not found.");

        var availableTopics = new List<object>();
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync(ct);
        await using (var cmd = new NpgsqlCommand(
            "SELECT id::text, name, is_active FROM topics WHERE subject_id = @sid AND is_active = true ORDER BY name LIMIT 100",
            conn))
        {
            cmd.Parameters.AddWithValue("sid", cls.SubjectId);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                availableTopics.Add(new
                {
                    topic_id = reader.GetString(0),
                    topic_name = reader.GetString(1),
                    is_active = reader.GetBoolean(2)
                });
            }
        }

        if (availableTopics.Count == 0)
        {
            return new
            {
                status = "NO_VALID_TOPICS",
                suggestions = Array.Empty<object>(),
                fallback_used = false,
                model = "none",
                prompt_version = "v1",
                message = "Môn học của lớp chưa có chủ đề hoạt động để gợi ý.",
                warnings = new[] { "NO_ACTIVE_TOPICS" }
            };
        }

        var baseUrl = configuration["AiService:BaseUrl"];
        if (string.IsNullOrWhiteSpace(baseUrl))
        {
            return new
            {
                status = "FALLBACK",
                suggestions = Array.Empty<object>(),
                fallback_used = true,
                model = "none",
                prompt_version = "v1",
                message = "Chưa cấu hình AI Service, vui lòng chọn chủ đề thủ công.",
                warnings = new[] { "AI_SERVICE_UNCONFIGURED" }
            };
        }

        var rawTitle = req.MaterialTitle.Trim();
        var safeTitle = rawTitle.Length > 250 ? rawTitle[..250] : rawTitle;
        var rawDescription = string.IsNullOrWhiteSpace(req.MaterialDescription)
            ? safeTitle
            : req.MaterialDescription.Trim();
        var safeDescription = rawDescription.Length > 1500 ? rawDescription[..1500] : rawDescription;

        var token = configuration["AiService:InternalToken"] ?? "dev_internal_ai_key";
        try
        {
            var client = httpClientFactory.CreateClient("AiService");
            using var httpReq = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl.TrimEnd('/')}/internal/materials/suggest-topics");
            httpReq.Headers.Add("X-Service-Token", token);
            httpReq.Content = JsonContent.Create(new
            {
                material_title = safeTitle,
                material_description = safeDescription,
                subject_name = subject.Name,
                available_topics = availableTopics
            });

            using var resp = await client.SendAsync(httpReq, ct);
            if (!resp.IsSuccessStatusCode)
            {
                logger.LogWarning("AI Service suggest-topics returned HTTP {StatusCode} for ClassId={ClassId}", (int)resp.StatusCode, classId);
                return new
                {
                    status = "FALLBACK",
                    suggestions = Array.Empty<object>(),
                    fallback_used = true,
                    model = "none",
                    prompt_version = "v1",
                    message = "Dịch vụ AI tạm thời không khả dụng, vui lòng chọn chủ đề thủ công.",
                    warnings = new[] { $"AI_HTTP_{(int)resp.StatusCode}" }
                };
            }

            var json = await resp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: ct);
            return json;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Failed to call AI Service suggest-topics for ClassId={ClassId}", classId);
            return new
            {
                status = "FALLBACK",
                suggestions = Array.Empty<object>(),
                fallback_used = true,
                model = "none",
                prompt_version = "v1",
                message = "Không thể kết nối AI Service, vui lòng chọn chủ đề thủ công.",
                warnings = new[] { "AI_SERVICE_UNAVAILABLE" }
            };
        }
    }

    public async Task<Assignment> CreateAssignmentAsync(Guid classId, Guid teacherId, CreateAssignmentRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.Title))
            throw new BadRequestException("title is required.");
        if (req.MaxScore <= 0)
            throw new BadRequestException("max_score must be > 0.");
        ValidateAssignmentDates(req.OpenAt, req.DueAt, req.CloseAt);

        if (req.Topics is { Count: > 0 })
        {
            var sum = Math.Round(req.Topics.Sum(t => t.Weight), 2);
            if (sum != 1.00m)
                throw new BusinessRuleException("Sum of assignment_topics weights must equal 1.00.", ErrorCode.InvalidTopicWeights);
        }

        var normalizedStatus = string.IsNullOrWhiteSpace(req.Status)
            ? "PUBLISHED"
            : req.Status.Trim().ToUpperInvariant();
        if (normalizedStatus is not ("DRAFT" or "PUBLISHED"))
            throw new BadRequestException("status must be DRAFT or PUBLISHED.");

        var policy = string.IsNullOrWhiteSpace(req.PublishGradesPolicy)
            ? "AFTER_GRADING"
            : req.PublishGradesPolicy.Trim().ToUpperInvariant();
        if (policy is not ("AFTER_GRADING" or "MANUAL" or "IMMEDIATE" or "AFTER_CLOSE" or "NEVER"))
            throw new BadRequestException("Chính sách công bố điểm không hợp lệ.");

        var assignmentType = string.IsNullOrWhiteSpace(req.AssignmentType)
            ? "HOMEWORK"
            : req.AssignmentType.Trim().ToUpperInvariant();
        if (assignmentType is not ("HOMEWORK" or "FILE_SUBMISSION" or "QUIZ_HOMEWORK" or "EXAM"))
            throw new BadRequestException("assignment_type must be FILE_SUBMISSION, QUIZ_HOMEWORK, HOMEWORK, or EXAM.");

        if (assignmentType == "QUIZ_HOMEWORK")
        {
            var requestedStatus = string.IsNullOrWhiteSpace(req.Status)
                ? "DRAFT"
                : req.Status.Trim().ToUpperInvariant();
            if (requestedStatus is not ("DRAFT" or "PUBLISHED"))
                throw new BadRequestException("status must be DRAFT or PUBLISHED.");

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var conn = db.Database.GetDbConnection();
            var dbTx = tx.GetDbTransaction();

            var showAnswers = req.ShowAnswersAfterSubmit ?? req.ShowCorrectAnswers ?? true;
            var quizCreated = await homeworkQuizSync.CreateHomeworkQuizAsync(
                conn,
                dbTx,
                new HomeworkQuizCreateInput(
                    ClassId: classId,
                    TeacherId: teacherId,
                    Title: req.Title,
                    Description: req.Description ?? req.Instructions,
                    SelectionMode: req.SelectionMode ?? "MANUAL",
                    MaxScore: req.MaxScore,
                    DurationMinutes: req.DurationMinutes,
                    MaxAttempts: req.MaxAttempts,
                    OpenAt: req.OpenAt,
                    DueAt: req.DueAt,
                    ShuffleQuestions: req.ShuffleQuestions,
                    ShuffleOptions: req.ShuffleOptions,
                    ShowAnswersAfterSubmit: showAnswers,
                    Questions: req.Questions),
                ct);

            var quizAssignment = new Assignment
            {
                ClassId = classId,
                CreatedBy = teacherId,
                Title = req.Title.Trim(),
                AssignmentType = "QUIZ_HOMEWORK",
                LinkedQuizId = quizCreated.QuizId,
                Description = req.Description?.Trim(),
                Instructions = (req.Instructions ?? req.Description)?.Trim(),
                MaxScore = quizCreated.MaxScore,
                OpenAt = req.OpenAt,
                DueAt = req.DueAt,
                CloseAt = req.DueAt ?? req.CloseAt,
                AllowLate = req.AllowLate,
                ShuffleQuestions = req.ShuffleQuestions,
                ShuffleOptions = req.ShuffleOptions,
                ShowCorrectAnswers = showAnswers,
                PublishGradesPolicy = "IMMEDIATE",
                Status = "DRAFT",
                RequireFileSubmission = false,
                IsActive = true,
                RowVersion = 1,
            };
            db.Assignments.Add(quizAssignment);

            if (req.Topics is { Count: > 0 })
            {
                foreach (var t in req.Topics)
                {
                    db.AssignmentTopics.Add(new AssignmentTopic
                    {
                        AssignmentId = quizAssignment.Id,
                        TopicId = t.TopicId,
                        Weight = Math.Round(t.Weight, 2)
                    });
                }
            }

            await db.SaveClassWriteAsync(teacherId, quizAssignment.ClassId, "ASSIGNMENT_CREATED", "ASSIGNMENT", quizAssignment.Id, ct);

            if (requestedStatus == "PUBLISHED")
            {
                var synced = await homeworkQuizSync.PublishLinkedQuizAsync(conn, dbTx, quizCreated.QuizId, teacherId, ct);
                quizAssignment.Status = "PUBLISHED";
                quizAssignment.MaxScore = synced.MaxScore;
                await db.SaveClassWriteAsync(teacherId, quizAssignment.ClassId, "ASSIGNMENT_PUBLISHED", "ASSIGNMENT", quizAssignment.Id, ct);
            }

            await tx.CommitAsync(ct);
            return quizAssignment;
        }

        var normalizedExts = FileFormatValidator.NormalizeExtensions(req.AllowedFileExtensions);
        if (req.RequireFileSubmission && normalizedExts.Count == 0)
            throw new BadRequestException("Khi bật bắt buộc nộp tệp, vui lòng chọn ít nhất 1 định dạng cho phép.");
        if (req.MaxFileSizeMb is < 1 or > 20)
            throw new BadRequestException("Dung lượng tệp tối đa phải trong khoảng 1–20 MB.");

        var assignment = new Assignment
        {
            ClassId = classId,
            CreatedBy = teacherId,
            Title = req.Title.Trim(),
            AssignmentType = assignmentType,
            Description = req.Description?.Trim(),
            Instructions = req.Instructions?.Trim(),
            MaxScore = req.MaxScore,
            OpenAt = req.OpenAt,
            DueAt = req.DueAt,
            CloseAt = req.CloseAt,
            AllowLate = req.AllowLate,
            ShuffleQuestions = req.ShuffleQuestions,
            ShuffleOptions = req.ShuffleOptions,
            ShowCorrectAnswers = req.ShowCorrectAnswers ?? false,
            PublishGradesPolicy = policy,
            Status = normalizedStatus,
            RequireFileSubmission = req.RequireFileSubmission,
            AllowedFileExtensions = FileFormatValidator.SerializeAllowedExtensionsJson(normalizedExts),
            MaxFileSizeMb = req.RequireFileSubmission ? (req.MaxFileSizeMb ?? 10) : req.MaxFileSizeMb,
            IsActive = true,
            RowVersion = 1
        };
        db.Assignments.Add(assignment);

        if (req.Topics is { Count: > 0 })
        {
            foreach (var t in req.Topics)
            {
                db.AssignmentTopics.Add(new AssignmentTopic
                {
                    AssignmentId = assignment.Id,
                    TopicId = t.TopicId,
                    Weight = Math.Round(t.Weight, 2)
                });
            }
        }

        await db.SaveClassWriteAsync(teacherId, assignment.ClassId, "ASSIGNMENT_CREATED", "ASSIGNMENT", assignment.Id, ct);
        return assignment;
    }

    public async Task<Assignment> UpdateAssignmentAsync(Guid assignmentId, Guid actorId, UpdateAssignmentRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.Title))
            throw new BadRequestException("title is required.");
        if (req.MaxScore <= 0)
            throw new BadRequestException("max_score must be > 0.");

        var assignment = await db.Assignments.FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
                         ?? throw new NotFoundException("Assignment not found.");

        if (assignment.Status != "DRAFT")
            throw new ConflictException(
                "Cần thu hồi bài tập về trạng thái Nháp trước khi chỉnh sửa.",
                ErrorCode.AssignmentMustRevokeToDraft);

        if (req.RowVersion != assignment.RowVersion)
            throw new ConflictException("Concurrency conflict on assignment.", ErrorCode.ConcurrencyConflict);

        ValidateAssignmentDates(req.OpenAt, req.DueAt, req.CloseAt);

        var targetStatus = req.Status.Trim().ToUpperInvariant();
        if (targetStatus is not ("DRAFT" or "PUBLISHED" or "CLOSED"))
            throw new BadRequestException("status must be DRAFT, PUBLISHED, or CLOSED.");

        var hasSubmitted = await db.Submissions.AnyAsync(
            s => s.AssignmentId == assignmentId, ct);
        if (hasSubmitted && req.MaxScore != assignment.MaxScore)
            throw new ConflictException("Cannot change maxScore after students have submitted.", ErrorCode.AssignmentHasSubmissions);

        if (hasSubmitted &&
            ((req.ShuffleQuestions.HasValue && req.ShuffleQuestions.Value != assignment.ShuffleQuestions) ||
             (req.ShuffleOptions.HasValue && req.ShuffleOptions.Value != assignment.ShuffleOptions)))
            throw new ConflictException("Không thể thay đổi cấu hình đảo câu hỏi hoặc đảo đáp án khi đã có học sinh làm bài.", ErrorCode.AssignmentHasSubmissions);

        var isQuizHomework = string.Equals(assignment.AssignmentType, "QUIZ_HOMEWORK", StringComparison.OrdinalIgnoreCase)
            && assignment.LinkedQuizId.HasValue;
        if (!isQuizHomework && targetStatus == "PUBLISHED")
        {
            await ValidateAssignmentForPublishAsync(assignmentId, req.Title, req.Instructions, req.MaxScore, ct);
        }

        db.Entry(assignment).Property(x => x.RowVersion).OriginalValue = req.RowVersion;
        assignment.Title = req.Title.Trim();
        if (req.Description is not null)
            assignment.Description = req.Description.Trim();
        assignment.Instructions = req.Instructions?.Trim();
        assignment.MaxScore = req.MaxScore;
        assignment.OpenAt = req.OpenAt;
        assignment.DueAt = req.DueAt; // Does NOT change is_late on existing submissions
        assignment.CloseAt = req.CloseAt;
        assignment.AllowLate = req.AllowLate;
        if (req.ShuffleQuestions.HasValue)
            assignment.ShuffleQuestions = req.ShuffleQuestions.Value;
        if (req.ShuffleOptions.HasValue)
            assignment.ShuffleOptions = req.ShuffleOptions.Value;
        if (req.ShowAnswersAfterSubmit.HasValue)
            assignment.ShowCorrectAnswers = req.ShowAnswersAfterSubmit.Value;
        else if (req.ShowCorrectAnswers.HasValue)
            assignment.ShowCorrectAnswers = req.ShowCorrectAnswers.Value;
        if (!string.IsNullOrWhiteSpace(req.PublishGradesPolicy))
        {
            var policy = req.PublishGradesPolicy.Trim().ToUpperInvariant();
            if (policy is not ("AFTER_GRADING" or "MANUAL" or "IMMEDIATE" or "AFTER_CLOSE" or "NEVER"))
                throw new BadRequestException("Chính sách công bố điểm không hợp lệ.");
            assignment.PublishGradesPolicy = policy;
        }
        if (req.MaxFileSizeMb is < 1 or > 20)
            throw new BadRequestException("Dung lượng tệp tối đa phải trong khoảng 1–20 MB.");

        var effectiveRequireFile = req.RequireFileSubmission ?? assignment.RequireFileSubmission;
        var nextAllowedExts = req.AllowedFileExtensions is not null
            ? FileFormatValidator.NormalizeExtensions(req.AllowedFileExtensions)
            : assignment.AllowedFileExtensionsList;
        if (effectiveRequireFile && nextAllowedExts.Count == 0)
            throw new BadRequestException("Khi bật bắt buộc nộp tệp, vui lòng chọn ít nhất 1 định dạng cho phép.");

        assignment.Status = targetStatus;
        assignment.RequireFileSubmission = effectiveRequireFile;
        if (req.AllowedFileExtensions is not null || !effectiveRequireFile)
            assignment.AllowedFileExtensions = effectiveRequireFile
                ? FileFormatValidator.SerializeAllowedExtensionsJson(nextAllowedExts)
                : (req.AllowedFileExtensions is not null ? FileFormatValidator.SerializeAllowedExtensionsJson(nextAllowedExts) : assignment.AllowedFileExtensions);
        if (req.MaxFileSizeMb.HasValue)
            assignment.MaxFileSizeMb = req.MaxFileSizeMb.Value;
        else if (effectiveRequireFile && !assignment.MaxFileSizeMb.HasValue)
            assignment.MaxFileSizeMb = 10;
        if (!string.IsNullOrWhiteSpace(req.AssignmentType))
        {
            var nextType = req.AssignmentType.Trim().ToUpperInvariant();
            if (nextType is not ("HOMEWORK" or "FILE_SUBMISSION" or "QUIZ_HOMEWORK" or "EXAM"))
                throw new BadRequestException("assignment_type must be FILE_SUBMISSION, QUIZ_HOMEWORK, HOMEWORK, or EXAM.");
            assignment.AssignmentType = nextType;
        }
        assignment.UpdatedAt = DateTimeOffset.UtcNow;

        if (req.Topics is not null)
        {
            if (req.Topics.Count > 0)
            {
                var sum = Math.Round(req.Topics.Sum(t => t.Weight), 2);
                if (sum != 1.00m)
                    throw new BusinessRuleException("Sum of assignment_topics weights must equal 1.00.", ErrorCode.InvalidTopicWeights);
            }

            var existingTopics = await db.AssignmentTopics
                .Where(at => at.AssignmentId == assignmentId)
                .ToListAsync(ct);
            db.AssignmentTopics.RemoveRange(existingTopics);

            foreach (var t in req.Topics)
            {
                db.AssignmentTopics.Add(new AssignmentTopic
                {
                    AssignmentId = assignmentId,
                    TopicId = t.TopicId,
                    Weight = Math.Round(t.Weight, 2)
                });
            }
        }

        if (isQuizHomework)
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var conn = db.Database.GetDbConnection();
            var dbTx = tx.GetDbTransaction();

            await homeworkQuizSync.UpdateHomeworkQuizMetadataAsync(
                conn,
                dbTx,
                assignment.LinkedQuizId!.Value,
                assignment.Title,
                assignment.Description ?? assignment.Instructions,
                assignment.MaxScore,
                assignment.DueAt,
                req.DurationMinutes,
                req.MaxAttempts,
                req.ShowAnswersAfterSubmit ?? req.ShowCorrectAnswers,
                req.ShuffleQuestions,
                req.ShuffleOptions,
                ct);

            if (targetStatus == "PUBLISHED")
            {
                var synced = await homeworkQuizSync.PublishLinkedQuizAsync(conn, dbTx, assignment.LinkedQuizId.Value, actorId, ct);
                assignment.MaxScore = synced.MaxScore;
                assignment.Status = "PUBLISHED";
            }

            await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_UPDATED", "ASSIGNMENT", assignment.Id, ct);
            await tx.CommitAsync(ct);
            return assignment;
        }

        await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_UPDATED", "ASSIGNMENT", assignment.Id, ct);
        return assignment;
    }

    public async Task<Assignment> RevokeAssignmentAsync(Guid assignmentId, Guid actorId, CancellationToken ct)
    {
        var assignment = await db.Assignments.FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
                         ?? throw new NotFoundException("Assignment not found.");

        if (assignment.Status == "DRAFT")
            return assignment;

        if (string.Equals(assignment.AssignmentType, "QUIZ_HOMEWORK", StringComparison.OrdinalIgnoreCase) &&
            assignment.LinkedQuizId.HasValue)
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await homeworkQuizSync.RevokeLinkedQuizAsync(
                db.Database.GetDbConnection(),
                tx.GetDbTransaction(),
                assignment.LinkedQuizId.Value,
                actorId,
                ct);

            assignment.Status = "DRAFT";
            assignment.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_REVOKED", "ASSIGNMENT", assignment.Id, ct);
            await tx.CommitAsync(ct);
            return assignment;
        }

        assignment.Status = "DRAFT";
        assignment.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_REVOKED", "ASSIGNMENT", assignment.Id, ct);
        return assignment;
    }

    public async Task<Assignment> PublishAssignmentAsync(Guid assignmentId, Guid actorId, CancellationToken ct)
    {
        var assignment = await db.Assignments.FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
                         ?? throw new NotFoundException("Assignment not found.");

        if (assignment.Status == "PUBLISHED")
            return assignment;

        if (string.Equals(assignment.AssignmentType, "QUIZ_HOMEWORK", StringComparison.OrdinalIgnoreCase) &&
            assignment.LinkedQuizId.HasValue)
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var synced = await homeworkQuizSync.PublishLinkedQuizAsync(
                db.Database.GetDbConnection(),
                tx.GetDbTransaction(),
                assignment.LinkedQuizId.Value,
                actorId,
                ct);

            assignment.Status = "PUBLISHED";
            assignment.MaxScore = synced.MaxScore;
            assignment.ShowCorrectAnswers = synced.ShowAnswersAfterSubmit;
            assignment.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_PUBLISHED", "ASSIGNMENT", assignment.Id, ct);
            await tx.CommitAsync(ct);
            return assignment;
        }

        var hasQuestions = await db.AssignmentQuestions.AsNoTracking()
            .AnyAsync(q => q.AssignmentId == assignmentId && q.IsActive, ct);

        if (hasQuestions || string.Equals(assignment.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase))
        {
            await ValidateAssignmentForPublishAsync(
                assignmentId,
                assignment.Title,
                assignment.Instructions ?? assignment.Description,
                assignment.MaxScore,
                ct);
        }
        else if (string.IsNullOrWhiteSpace(assignment.Title) ||
                 (string.IsNullOrWhiteSpace(assignment.Instructions) && string.IsNullOrWhiteSpace(assignment.Description)))
        {
            throw new BadRequestException("Không thể xuất bản: bài tập cần có tiêu đề và nội dung hướng dẫn.");
        }

        assignment.Status = "PUBLISHED";
        assignment.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_PUBLISHED", "ASSIGNMENT", assignment.Id, ct);
        return assignment;
    }

    public async Task DeleteAssignmentAsync(Guid assignmentId, Guid actorId, CancellationToken ct)
    {
        var assignment = await db.Assignments.FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
                         ?? throw new NotFoundException("Assignment not found.");

        if (string.Equals(assignment.AssignmentType, "QUIZ_HOMEWORK", StringComparison.OrdinalIgnoreCase) &&
            assignment.LinkedQuizId.HasValue)
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var quizId = assignment.LinkedQuizId.Value;
            await homeworkQuizSync.DeleteLinkedQuizIfUnusedAsync(
                db.Database.GetDbConnection(),
                tx.GetDbTransaction(),
                quizId,
                ct);
            db.Assignments.Remove(assignment);
            await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_DELETED", "ASSIGNMENT", assignment.Id, ct);
            await tx.CommitAsync(ct);
            return;
        }

        var hasSubmissions = await db.Submissions.AnyAsync(s => s.AssignmentId == assignmentId, ct);
        if (hasSubmissions)
            throw new ConflictException("Cannot delete assignment with existing submissions.", ErrorCode.AssignmentHasSubmissions);

        db.Assignments.Remove(assignment);
        await db.SaveClassWriteAsync(actorId, assignment.ClassId, "ASSIGNMENT_DELETED", "ASSIGNMENT", assignment.Id, ct);
    }

    public async Task<Submission> SubmitAssignmentAsync(Guid assignmentId, Guid studentId, SubmitAssignmentRequest req, CancellationToken ct)
    {
        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
            ?? throw new NotFoundException("Assignment not found.");
        if (assignment.Status != "PUBLISHED")
            throw new ForbiddenException("Bài tập hiện không mở để nộp bài.");
        if (IsBeforeOpening(assignment)) throw new ForbiddenException("Bài kiểm tra chưa mở.");
        if (assignment.RequireFileSubmission && string.IsNullOrWhiteSpace(req.AttachmentKey))
            throw new BadRequestException("Bài tập này bắt buộc phải tải lên tệp bài làm trước khi nộp.", ErrorCode.FileRequired);
        if (string.IsNullOrWhiteSpace(req.TextContent) && string.IsNullOrWhiteSpace(req.AttachmentKey))
            throw new BadRequestException("Hãy nhập nội dung hoặc chọn tệp để nộp.");
        if ((assignment.AssignmentType == "EXAM" && await db.AssignmentQuestions.AnyAsync(q => q.AssignmentId == assignmentId && q.IsActive, ct))
            || await db.Submissions.AnyAsync(s => s.AssignmentId == assignmentId && s.StudentId == studentId && s.Status == "DRAFT", ct))
            throw new ConflictException("Hãy tiếp tục làm và nộp bài từ bản nháp.");

        var cls = await db.Classes.AsNoTracking().FirstOrDefaultAsync(c => c.Id == assignment.ClassId, ct)
                  ?? throw new NotFoundException("Class not found.");

        var classSettings = ClassService.ParseSettings(cls.Settings);
        var allowLate = assignment.AllowLate ?? classSettings.AllowLate;

        var now = DateTimeOffset.UtcNow;
        var isLate = assignment.DueAt.HasValue && now > assignment.DueAt.Value;
        if (isLate && !allowLate)
            throw new ForbiddenException("Late submissions are not allowed for this assignment.");

        var isExam = string.Equals(assignment.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase);
        await using var tx = db.Database.IsRelational() && db.Database.CurrentTransaction is null
            ? await db.Database.BeginTransactionAsync(ct)
            : null;
        if (db.Database.IsRelational())
        {
            var k1 = BitConverter.ToInt32(assignmentId.ToByteArray(), 0);
            var k2 = BitConverter.ToInt32(studentId.ToByteArray(), 0);
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({k1}, {k2})", ct);
        }

        if (isExam || string.Equals(assignment.AssignmentType, "HOMEWORK", StringComparison.OrdinalIgnoreCase))
        {
            var alreadySubmitted = await db.Submissions.AnyAsync(
                s => s.AssignmentId == assignmentId &&
                     s.StudentId == studentId &&
                     s.ScanStatus != "REJECTED" && (s.Status == "SUBMITTED" || s.Status == "LATE" || s.Status == "GRADED"),
                ct);
            if (alreadySubmitted)
                throw new ConflictException(
                    isExam
                        ? "Bạn đã hoàn thành bài kiểm tra. Bài kiểm tra này chỉ được nộp một lần."
                        : "Bạn đã nộp bài tập này rồi.",
                    ErrorCode.AssignmentHasSubmissions);
        }

        long? fileSize = null;
        string? mime = req.AttachmentMime;
        var scanStatus = "CLEAN";

        if (!string.IsNullOrWhiteSpace(req.AttachmentKey))
        {
            if (!req.AttachmentKey.StartsWith($"uploads/{assignment.ClassId}/submission/", StringComparison.Ordinal)
                || req.AttachmentKey.Contains("..") || req.AttachmentKey.Contains('\\')) throw new ForbiddenException();

            var allowedExts = assignment.AllowedFileExtensionsList;
            var maxMb = assignment.MaxFileSizeMb ?? 20;
            var head = await FileFormatValidator.ValidateStoredObjectAsync(
                storage,
                req.AttachmentKey,
                allowedExts.Count > 0 ? allowedExts : null,
                maxMb,
                ct);

            fileSize = head.ContentLength;
            mime ??= head.ContentType;
            scanStatus = "PENDING";
        }

        var maxVersion = await db.Submissions
            .Where(s => s.AssignmentId == assignmentId && s.StudentId == studentId)
            .MaxAsync(s => (int?)s.Version, ct) ?? 0;

        var submission = new Submission
        {
            AssignmentId = assignmentId,
            StudentId = studentId,
            Version = maxVersion + 1,
            TextContent = req.TextContent,
            AttachmentKey = req.AttachmentKey,
            AttachmentMime = mime,
            FileSizeBytes = fileSize,
            ScanStatus = scanStatus,
            IsLate = isLate,
            Status = isLate ? "LATE" : "SUBMITTED",
            SubmittedAt = now
        };
        db.Submissions.Add(submission);
        await db.SaveChangesAsync(ct);
        if (tx is not null) await tx.CommitAsync(ct);

        if (scanStatus == "PENDING")
            backgroundJobs.Enqueue<MagicBytesScanJob>(j => j.ScanSubmissionAsync(submission.Id));

        return submission;
    }

    public async Task<Submission> GradeSubmissionAsync(Guid submissionId, Guid teacherId, GradeSubmissionRequest req, CancellationToken ct)
    {
        var submission = await db.Submissions.FirstOrDefaultAsync(s => s.Id == submissionId, ct)
                         ?? throw new NotFoundException("Submission not found.");

        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == submission.AssignmentId, ct)
            ?? throw new NotFoundException("Assignment not found.");

        if (submission.ScanStatus != "CLEAN") throw new BusinessRuleException("Tệp chưa đạt kiểm tra an toàn.");
        if (await db.SubmissionAnswers.AnyAsync(a => a.SubmissionId == submissionId, ct))
            throw new BusinessRuleException("Hãy chấm từng câu trước khi công bố điểm.");
        if (!req.Score.HasValue || req.Score < 0 || req.Score > assignment.MaxScore)
            throw new BadRequestException($"score must be within [0, {assignment.MaxScore}].");

        var visibleBefore = CanShowResult(assignment, submission);
        var oldScore = submission.Score;
        var oldFeedback = submission.Feedback;
        submission.Score = Math.Round(req.Score.Value, 2);
        submission.Feedback = req.Feedback?.Trim();
        submission.Status = "GRADED";
        submission.NeedsManualGrading = false;
        submission.GradesPublished = req.PublishGrades ?? (assignment.PublishGradesPolicy != "MANUAL");
        submission.GradedBy = teacherId;
        submission.GradedAt = DateTimeOffset.UtcNow;
        submission.UpdatedAt = DateTimeOffset.UtcNow;

        var audited = await db.SaveClassWriteAsync(teacherId, assignment.ClassId, "ASSIGNMENT_GRADED",
            "ASSIGNMENT", assignment.Id, ct, details: new { submissionId, oldScore, newScore = submission.Score });

        if (!audited && oldScore.HasValue)
        {
            await auditLogger.LogAsync(
                teacherId,
                "SUBMISSION_REGRADED",
                "SUBMISSION",
                submissionId.ToString(),
                metadata: new { oldScore, newScore = submission.Score },
                ct: ct);
        }

        var hasTopics = await db.AssignmentTopics.AnyAsync(at => at.AssignmentId == assignment.Id, ct);
        if (hasTopics)
        {
            var jobId = await aiDispatcher.EnqueueJobAsync(
                submission.StudentId, assignment.ClassId, null, submission.Id, "PENDING", ct);
            backgroundJobs.Enqueue<IAiAnalysisDispatcher>(d => d.DispatchJobToAiServiceAsync(jobId, CancellationToken.None));
        }

        var contentChanged = oldScore != submission.Score
            || !string.Equals(oldFeedback ?? string.Empty, submission.Feedback ?? string.Empty, StringComparison.Ordinal);
        await TrySendAssignmentGradedNotificationAsync(assignment, submission, visibleBefore, contentChanged, ct);

        return submission;
    }

    private async Task TrySendAssignmentGradedNotificationAsync(
        Assignment assignment,
        Submission submission,
        bool visibleBefore,
        bool contentChanged,
        CancellationToken ct)
    {
        var visibleAfter = CanShowResult(assignment, submission);
        if (!visibleAfter) return;

        bool isUpdate;
        if (!visibleBefore)
            isUpdate = false;
        else if (contentChanged)
            isUpdate = true;
        else
            return;

        var isExam = string.Equals(assignment.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase);
        var title = isUpdate
            ? (isExam ? "Điểm bài kiểm tra đã được cập nhật" : "Điểm bài tập đã được cập nhật")
            : (isExam ? "Đã có điểm bài kiểm tra" : "Đã có điểm bài tập");
        var body = isUpdate
            ? $"Kết quả bài \"{assignment.Title}\" vừa được giáo viên cập nhật. Nhấn để xem chi tiết."
            : $"Bài \"{assignment.Title}\" đã có điểm. Nhấn để xem chi tiết kết quả.";
        var payload = new
        {
            classId = assignment.ClassId,
            assignmentId = assignment.Id,
            assignmentType = isExam ? "EXAM" : "HOMEWORK"
        };

        try
        {
            await notifications.SendAsync(submission.StudentId, "ASSIGNMENT_GRADED", title, body, payload, ct);
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "Failed to send ASSIGNMENT_GRADED notification for SubmissionId={SubmissionId} StudentId={StudentId}",
                submission.Id,
                submission.StudentId);
        }
    }
}
