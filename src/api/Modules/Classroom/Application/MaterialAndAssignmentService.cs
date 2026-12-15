using System.Net.Http.Json;
using System.Text.Json;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Modules.Classroom.Domain;
using Modules.Classroom.Infrastructure;
using Npgsql;
using Shared.Kernel.Authorization;
using Shared.Kernel.Contracts;
using Shared.Kernel.Exceptions;
using Shared.Kernel.Results;

namespace Modules.Classroom.Application;

public sealed record PresignUploadRequest(Guid ClassId, string Purpose, string FileName, string ContentType, long FileSizeBytes);
public sealed record SuggestMaterialTopicsRequest(string MaterialTitle, string? MaterialDescription);
public sealed record CreateMaterialRequest(string Title, string? Description, string MaterialType, string? StorageKey, string? ExternalUrl, string? MimeType, List<Guid>? TopicIds);

public sealed record TopicWeightInput(Guid TopicId, decimal Weight);
public sealed record CreateAssignmentRequest(string Title, string? Instructions, decimal MaxScore, DateTimeOffset? OpenAt, DateTimeOffset? DueAt, DateTimeOffset? CloseAt, bool? AllowLate, List<TopicWeightInput>? Topics);
public sealed record UpdateAssignmentRequest(string Title, string? Instructions, decimal MaxScore, DateTimeOffset? OpenAt, DateTimeOffset? DueAt, DateTimeOffset? CloseAt, bool? AllowLate, string Status, int RowVersion);
public sealed record SubmitAssignmentRequest(string? TextContent, string? AttachmentKey, string? AttachmentMime);
public sealed record GradeSubmissionRequest(decimal Score, string? Feedback);

internal sealed class MaterialAndAssignmentService(
    ClassroomDbContext db,
    IObjectStorageService storage,
    IClassMembershipChecker membershipChecker,
    IBackgroundJobClient backgroundJobs,
    IAuditLogger auditLogger,
    IAiAnalysisDispatcher aiDispatcher,
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    ILogger<MaterialAndAssignmentService> logger)
{
    private const long MaxMaterialBytes = 50L * 1024 * 1024;
    private const long MaxSubmissionBytes = 20L * 1024 * 1024;

    private static readonly HashSet<string> AllowedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        "pdf", "docx", "pptx", "xlsx", "png", "jpg", "jpeg", "mp4"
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

        if (!isAdmin && await membershipChecker.IsClassArchivedAsync(ClassResourceType.Class, req.ClassId, null, ct))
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

        var ext = Path.GetExtension(req.FileName).TrimStart('.').ToLowerInvariant();
        if (!AllowedExtensions.Contains(ext))
            throw new BusinessRuleException("File type not allowed. Allowed: PDF, DOCX, PPTX, XLSX, PNG, JPG, MP4.");

        var maxBytes = purpose == "MATERIAL" ? MaxMaterialBytes : MaxSubmissionBytes;
        if (req.FileSizeBytes <= 0 || req.FileSizeBytes > maxBytes)
            throw new BadRequestException($"File size must be between 1 and {maxBytes} bytes.");

        var objectKey = $"uploads/{req.ClassId}/{purpose.ToLowerInvariant()}/{Guid.NewGuid():N}.{ext}";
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
            if (head.ContentLength > MaxMaterialBytes)
                throw new BadRequestException("Material exceeds 50 MB limit.");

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

        await db.SaveChangesAsync(ct);

        if (scanStatus == "PENDING")
        {
            backgroundJobs.Enqueue<MagicBytesScanJob>(j => j.ScanMaterialAsync(mat.Id));
        }

        return mat;
    }

    public async Task<object> GetMaterialDownloadUrlAsync(Guid materialId, CancellationToken ct)
    {
        var mat = await db.Materials.AsNoTracking().FirstOrDefaultAsync(m => m.Id == materialId && m.IsActive, ct)
                  ?? throw new NotFoundException("Material not found.");

        if (mat.ScanStatus == "REJECTED")
            throw new BusinessRuleException("Material failed security scan and is unavailable.");

        if (string.IsNullOrWhiteSpace(mat.StorageKey))
            return new { downloadUrl = mat.ExternalUrl };

        var url = await storage.CreatePresignedDownloadUrlAsync(mat.StorageKey, TimeSpan.FromMinutes(10), ct);
        return new { downloadUrl = url, expiresInSeconds = 600 };
    }

    public async Task<object> SuggestMaterialTopicsAsync(Guid classId, SuggestMaterialTopicsRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.MaterialTitle))
            throw new BadRequestException("MaterialTitle is required.");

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

        var description = string.IsNullOrWhiteSpace(req.MaterialDescription)
            ? req.MaterialTitle.Trim()
            : req.MaterialDescription.Trim();

        var token = configuration["AiService:InternalToken"] ?? "dev_internal_ai_key";
        try
        {
            var client = httpClientFactory.CreateClient("AiService");
            using var httpReq = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl.TrimEnd('/')}/internal/materials/suggest-topics");
            httpReq.Headers.Add("X-Service-Token", token);
            httpReq.Content = JsonContent.Create(new
            {
                material_title = req.MaterialTitle.Trim(),
                material_description = description,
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
        if (req.MaxScore <= 0)
            throw new BadRequestException("max_score must be > 0.");
        if (req.OpenAt.HasValue && req.CloseAt.HasValue && req.CloseAt <= req.OpenAt)
            throw new BadRequestException("close_at must be greater than open_at.");

        if (req.Topics is { Count: > 0 })
        {
            var sum = Math.Round(req.Topics.Sum(t => t.Weight), 2);
            if (sum != 1.00m)
                throw new BusinessRuleException("Sum of assignment_topics weights must equal 1.00.", ErrorCode.InvalidTopicWeights);
        }

        var assignment = new Assignment
        {
            ClassId = classId,
            CreatedBy = teacherId,
            Title = req.Title.Trim(),
            Instructions = req.Instructions?.Trim(),
            MaxScore = req.MaxScore,
            OpenAt = req.OpenAt,
            DueAt = req.DueAt,
            CloseAt = req.CloseAt,
            AllowLate = req.AllowLate,
            Status = "PUBLISHED",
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

        await db.SaveChangesAsync(ct);
        return assignment;
    }

    public async Task<Assignment> UpdateAssignmentAsync(Guid assignmentId, UpdateAssignmentRequest req, CancellationToken ct)
    {
        var assignment = await db.Assignments.FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
                         ?? throw new NotFoundException("Assignment not found.");

        if (req.RowVersion != assignment.RowVersion)
            throw new ConflictException("Concurrency conflict on assignment.", ErrorCode.ConcurrencyConflict);

        if (req.OpenAt.HasValue && req.CloseAt.HasValue && req.CloseAt <= req.OpenAt)
            throw new BadRequestException("close_at must be greater than open_at.");

        db.Entry(assignment).Property(x => x.RowVersion).OriginalValue = req.RowVersion;
        assignment.Title = req.Title.Trim();
        assignment.Instructions = req.Instructions?.Trim();
        assignment.MaxScore = req.MaxScore;
        assignment.OpenAt = req.OpenAt;
        assignment.DueAt = req.DueAt; // Does NOT change is_late on existing submissions
        assignment.CloseAt = req.CloseAt;
        assignment.AllowLate = req.AllowLate;
        assignment.Status = req.Status.Trim().ToUpperInvariant();

        await db.SaveChangesAsync(ct);
        return assignment;
    }

    public async Task DeleteAssignmentAsync(Guid assignmentId, CancellationToken ct)
    {
        var assignment = await db.Assignments.FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
                         ?? throw new NotFoundException("Assignment not found.");

        var hasSubmissions = await db.Submissions.AnyAsync(s => s.AssignmentId == assignmentId, ct);
        if (hasSubmissions)
            throw new ConflictException("Cannot delete assignment with existing submissions.", ErrorCode.AssignmentHasSubmissions);

        db.Assignments.Remove(assignment);
        await db.SaveChangesAsync(ct);
    }

    public async Task<Submission> SubmitAssignmentAsync(Guid assignmentId, Guid studentId, SubmitAssignmentRequest req, CancellationToken ct)
    {
        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct)
            ?? throw new NotFoundException("Assignment not found.");

        var cls = await db.Classes.AsNoTracking().FirstOrDefaultAsync(c => c.Id == assignment.ClassId, ct)
                  ?? throw new NotFoundException("Class not found.");

        var classSettings = ClassService.ParseSettings(cls.Settings);
        var allowLate = assignment.AllowLate ?? classSettings.AllowLate;

        var now = DateTimeOffset.UtcNow;
        var isLate = assignment.DueAt.HasValue && now > assignment.DueAt.Value;
        if (isLate && !allowLate)
            throw new ForbiddenException("Late submissions are not allowed for this assignment.");

        long? fileSize = null;
        string? mime = req.AttachmentMime;
        var scanStatus = "CLEAN";

        if (!string.IsNullOrWhiteSpace(req.AttachmentKey))
        {
            var head = await storage.HeadObjectAsync(req.AttachmentKey, ct);
            if (!head.Exists)
                throw new BadRequestException("Submission attachment not found in storage.");
            if (head.ContentLength > MaxSubmissionBytes)
                throw new BadRequestException("Submission attachment exceeds 20 MB limit.");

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

        if (req.Score < 0 || req.Score > assignment.MaxScore)
            throw new BadRequestException($"score must be within [0, {assignment.MaxScore}].");

        var oldScore = submission.Score;
        submission.Score = Math.Round(req.Score, 2);
        submission.Feedback = req.Feedback?.Trim();
        submission.Status = "GRADED";
        submission.GradedBy = teacherId;
        submission.GradedAt = DateTimeOffset.UtcNow;
        submission.UpdatedAt = DateTimeOffset.UtcNow;

        await db.SaveChangesAsync(ct);

        if (oldScore.HasValue)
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

        return submission;
    }
}
