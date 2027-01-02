using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Modules.QuestionBank.Application;
using Modules.QuestionBank.Infrastructure;
using Shared.Kernel.Authorization;
using Shared.Kernel.Concurrency;
using Shared.Kernel.Contracts;

namespace Modules.QuestionBank;

public static class QuestionBankModule
{
    private static bool IsAdmin(HttpContext http)
        => string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);

    private static bool IsStudent(HttpContext http)
        => string.Equals(http.User.GetSystemRole(), SystemRoles.Student, StringComparison.OrdinalIgnoreCase);

    public static IServiceCollection AddQuestionBankModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddDbContext<QuestionBankDbContext>((sp, options) =>
        {
            options.UseNpgsql(configuration.GetConnectionString("DefaultConnection"))
                   .UseSnakeCaseNamingConvention();
            options.AddInterceptors(sp.GetRequiredService<ConcurrencySaveChangesInterceptor>());
        });

        services.AddHttpClient("AiService");
        services.AddScoped<QuestionBankService>();
        services.AddScoped<DocumentQuestionImportService>();
        services.AddScoped<IHybridAiExtractor, HttpHybridAiExtractor>();
        services.AddScoped<HybridQuestionImportService>();
        services.AddScoped<IQuestionBankSnapshotReader, QuestionBankSnapshotReader>();
        services.AddScoped<IQuestionBankCloner, QuestionBankCloner>();
        return services;
    }

    public static IEndpointRouteBuilder MapQuestionBankEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var subjGroup = endpoints.MapGroup("/api/v1/subjects").WithTags("Subjects");

        subjGroup.MapGet("/", async (HttpContext http, QuestionBankService svc, CancellationToken ct, bool mine = false) =>
            Results.Ok(await svc.GetSubjectsAsync(http.User.GetUserId(), IsAdmin(http), mine, ct)))
            .RequireAuthorization(PolicyNames.RequireUser);

        subjGroup.MapPost("/", async (CreateSubjectRequest req, QuestionBankService svc, CancellationToken ct) =>
            Results.Created("/api/v1/subjects", await svc.CreateSubjectAsync(req, ct)))
            .RequireAuthorization(PolicyNames.RequireAdmin);

        endpoints.MapPost("/api/v1/admin/subjects", async (CreateSubjectRequest req, QuestionBankService svc, CancellationToken ct) =>
            Results.Created("/api/v1/subjects", await svc.CreateSubjectAsync(req, ct)))
            .WithTags("Subjects")
            .RequireAuthorization(PolicyNames.RequireAdmin);

        subjGroup.MapGet("/{subjectId:guid}/topics", async (
            Guid subjectId,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetTopicsAsync(subjectId, http.User.GetUserId(), IsAdmin(http), IsStudent(http), ct)))
            .RequireAuthorization(PolicyNames.RequireUser);

        subjGroup.MapPost("/{subjectId:guid}/topics", async (
            Guid subjectId,
            CreateTopicRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateTopicAsync(
                http.User.GetUserId(), IsAdmin(http), req with { SubjectId = subjectId }, ct);
            return Results.Created($"/api/v1/topics/{created.Id}", created);
        }).RequireAuthorization(PolicyNames.RequireUser);

        var topicGroup = endpoints.MapGroup("/api/v1/topics").WithTags("Topics").RequireAuthorization(PolicyNames.RequireUser);

        topicGroup.MapGet("/", async (
            Guid subjectId,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetTopicsAsync(subjectId, http.User.GetUserId(), IsAdmin(http), IsStudent(http), ct)));

        topicGroup.MapPost("/", async (
            CreateTopicRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateTopicAsync(http.User.GetUserId(), IsAdmin(http), req, ct);
            return Results.Created($"/api/v1/topics/{created.Id}", created);
        });

        topicGroup.MapPatch("/{topicId:guid}", async (Guid topicId, UpdateTopicRequest req, QuestionBankService svc, CancellationToken ct) =>
            Results.Ok(await svc.UpdateTopicAsync(topicId, req, ct)))
            .RequireAuthorization(PolicyNames.RequireAdmin);

        topicGroup.MapDelete("/{topicId:guid}", async (Guid topicId, QuestionBankService svc, CancellationToken ct) =>
        {
            await svc.DeleteOrDeactivateTopicAsync(topicId, ct);
            return Results.NoContent();
        }).RequireAuthorization(PolicyNames.RequireAdmin);

        topicGroup.MapPost("/{topicId:guid}/prerequisites", async (
            Guid topicId,
            AddPrerequisiteRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Created(
                $"/api/v1/topics/{topicId}/prerequisites",
                await svc.AddPrerequisiteAsync(topicId, req.PrerequisiteTopicId, http.User.GetUserId(), IsAdmin(http), ct)));

        topicGroup.MapDelete("/{topicId:guid}/prerequisites/{prereqId:guid}", async (
            Guid topicId,
            Guid prereqId,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            await svc.DeletePrerequisiteAsync(topicId, prereqId, ct);
            return Results.NoContent();
        }).RequireAuthorization(PolicyNames.RequireAdmin);

        var qGroup = endpoints.MapGroup("/api/v1/questions").WithTags("Questions").RequireAuthorization(PolicyNames.RequireEducator);

        qGroup.MapGet("/", async (
            Guid? classId,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetQuestionsAsync(classId, http.User.GetUserId(), ct)));

        qGroup.MapGet("/{questionId:guid}", async (Guid questionId, HttpContext http,
            QuestionBankService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetEditableQuestionAsync(questionId, http.User.GetUserId(), ct)));

        qGroup.MapPost("/media", async (
            IFormFile file,
            HttpContext http,
            QuestionBankService svc,
            IObjectStorageService storage,
            CancellationToken ct) =>
        {
            await svc.EnsureCanWriteAnySubjectAsync(http.User.GetUserId(), IsAdmin(http), ct);
            if (file is null || file.Length <= 0 || file.Length > 20L * 1024 * 1024)
                return Results.BadRequest(new { errorCode = "VALIDATION_ERROR", message = "Dung lượng tệp phải từ 1 byte đến 20 MB." });

            using var ms = new MemoryStream();
            await file.CopyToAsync(ms, ct);
            var bytes = ms.ToArray();

            var detected = DetectQuestionBankMedia(bytes, file.FileName, file.ContentType);
            if (detected is null)
                return Results.BadRequest(new { errorCode = "VALIDATION_ERROR", message = "Định dạng không hỗ trợ. Chỉ chấp nhận ảnh (PNG, JPG, WebP) hoặc âm thanh/tệp (MP3, WAV, OGG, M4A, PDF, DOCX)." });

            if (detected.Value.IsImage && bytes.LongLength > 5L * 1024 * 1024)
                return Results.BadRequest(new { errorCode = "VALIDATION_ERROR", message = "Dung lượng ảnh tối đa 5 MB." });

            var objectKey = $"question-bank/media/{Guid.NewGuid():N}.{detected.Value.Extension}";
            await storage.PutRawBytesAsync(objectKey, bytes, detected.Value.MimeType, ct);

            return Results.Ok(new
            {
                objectKey,
                mimeType = detected.Value.MimeType,
                sizeBytes = bytes.LongLength
            });
        }).DisableAntiforgery();

        endpoints.MapGet("/api/v1/questions/media", async (
            string objectKey,
            HttpContext http,
            IObjectStorageService storage,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(objectKey)
                || !objectKey.StartsWith("question-bank/media/", StringComparison.Ordinal)
                || objectKey.Contains("..", StringComparison.Ordinal)
                || objectKey.Contains('\\'))
            {
                return Results.Forbid();
            }

            var loaded = await storage.TryReadBytesAsync(objectKey, ct);
            if (loaded is null)
                return Results.NotFound();

            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            http.Response.Headers["Cache-Control"] = "private, max-age=300";
            return Results.File(loaded.Value.Content, loaded.Value.ContentType);
        }).WithTags("Questions").RequireAuthorization(PolicyNames.RequireUser);

        qGroup.MapGet("/import/template", (HybridQuestionImportService hybridImporter) =>
        {
            var bytes = hybridImporter.BuildSampleTemplateDocx();
            return Results.File(
                bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "Mau_Cau_Hoi_SmartClass.docx");
        });

        qGroup.MapPost("/import/parse", async (
            HttpRequest request,
            HttpContext http,
            HybridQuestionImportService hybridImporter,
            CancellationToken ct) =>
        {
            if (!request.HasFormContentType)
                return Results.BadRequest(new { errorCode = "INVALID_CONTENT_TYPE", message = "Yêu cầu multipart/form-data với tệp .docx hoặc .pdf." });

            var form = await request.ReadFormAsync(ct);
            if (!Guid.TryParse(form["classId"].ToString(), out var classId))
                return Results.BadRequest(new { errorCode = "VALIDATION_ERROR", message = "Vui lòng truyền classId hợp lệ." });

            var file = form.Files.GetFile("file") ?? form.Files.FirstOrDefault();
            var mode = form["mode"].ToString();
            return Results.Ok(await hybridImporter.ParseAsync(http.User.GetUserId(), classId, file, mode, ct));
        }).DisableAntiforgery();

        qGroup.MapPost("/import/commit", async (
            CommitImportedQuestionsRequest req,
            HttpContext http,
            HybridQuestionImportService hybridImporter,
            CancellationToken ct) =>
        {
            var result = await hybridImporter.CommitAsync(http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/questions?classId={req.ClassId}", result);
        });

        qGroup.MapPost("/import-document", async (
            Guid? classId,
            HttpRequest request,
            HttpContext http,
            QuestionBankService svc,
            DocumentQuestionImportService importer,
            CancellationToken ct) =>
        {
            await svc.EnsureCanWriteAnySubjectAsync(http.User.GetUserId(), IsAdmin(http), ct);
            if (!request.HasFormContentType)
                return Results.BadRequest(new { errorCode = "INVALID_CONTENT_TYPE", message = "Yêu cầu multipart/form-data với tệp .docx hoặc .pdf." });

            var form = await request.ReadFormAsync(ct);
            var resolvedClassId = classId;
            if (!resolvedClassId.HasValue && Guid.TryParse(form["classId"].ToString(), out var formClassId))
                resolvedClassId = formClassId;

            if (resolvedClassId.HasValue)
                await svc.EnsureClassTeacherAsync(resolvedClassId.Value, http.User.GetUserId(), ct);

            var file = form.Files.GetFile("file") ?? form.Files.FirstOrDefault();
            var targetMode = form["targetMode"].ToString();
            return Results.Ok(await importer.ImportAsync(file, targetMode, ct));
        }).DisableAntiforgery();

        qGroup.MapPost("/", async (
            CreateQuestionRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateQuestionAsync(http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/questions/{created.Id}", created);
        });

        qGroup.MapPost("/clone-from-class", async (
            CloneQuestionsFromClassRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            var result = await svc.CloneQuestionsFromClassAsync(http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/questions?classId={req.TargetClassId}", result);
        });

        qGroup.MapPatch("/{questionId:guid}", async (
            Guid questionId,
            UpdateQuestionRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.UpdateQuestionAsync(questionId, http.User.GetUserId(), req, ct)));

        qGroup.MapPut("/{questionId:guid}", async (
            Guid questionId,
            UpdateQuestionRequest req,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.UpdateQuestionAsync(questionId, http.User.GetUserId(), req, ct)));

        qGroup.MapDelete("/{questionId:guid}", async (
            Guid questionId,
            HttpContext http,
            QuestionBankService svc,
            CancellationToken ct) =>
        {
            await svc.ArchiveQuestionAsync(questionId, http.User.GetUserId(), ct);
            return Results.NoContent();
        });

        return endpoints;
    }

    private static (string Extension, string MimeType, bool IsImage)? DetectQuestionBankMedia(
        byte[] data,
        string? fileName,
        string? declaredMime)
    {
        if (data.Length < 4)
            return null;

        var mime = declaredMime?.Trim().ToLowerInvariant();
        if (mime is "image/svg+xml" or "text/html" or "application/xhtml+xml" or "text/xml" or "application/xml")
            return null;

        // Reject ELF / PE executables
        if (data[0] == 0x7F && data[1] == 0x45 && data[2] == 0x4C && data[3] == 0x46)
            return null;
        if (data[0] == 0x4D && data[1] == 0x5A)
            return null;

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (data.Length >= 12 &&
            data[0] == 0x89 && data[1] == 0x50 && data[2] == 0x4E && data[3] == 0x47 &&
            data[4] == 0x0D && data[5] == 0x0A && data[6] == 0x1A && data[7] == 0x0A)
        {
            return string.IsNullOrWhiteSpace(mime) || mime == "image/png" ? ("png", "image/png", true) : null;
        }

        // JPEG: FF D8 FF
        if (data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF)
        {
            return string.IsNullOrWhiteSpace(mime) || mime is "image/jpeg" or "image/jpg"
                ? ("jpg", "image/jpeg", true)
                : null;
        }

        // WebP: RIFF....WEBP
        if (data.Length >= 12 &&
            data[0] == 0x52 && data[1] == 0x49 && data[2] == 0x46 && data[3] == 0x46 &&
            data[8] == 0x57 && data[9] == 0x45 && data[10] == 0x42 && data[11] == 0x50)
        {
            return string.IsNullOrWhiteSpace(mime) || mime == "image/webp" ? ("webp", "image/webp", true) : null;
        }

        // WAV: RIFF....WAVE
        if (data.Length >= 12 &&
            data[0] == 0x52 && data[1] == 0x49 && data[2] == 0x46 && data[3] == 0x46 &&
            data[8] == 0x57 && data[9] == 0x41 && data[10] == 0x56 && data[11] == 0x45)
        {
            return ("wav", "audio/wav", false);
        }

        // OGG: OggS
        if (data[0] == 0x4F && data[1] == 0x67 && data[2] == 0x67 && data[3] == 0x53)
            return ("ogg", "audio/ogg", false);

        // MP3: ID3 tag or MPEG frame sync (FF FB / FF F3 / FF F2 / FF FA)
        if ((data[0] == 0x49 && data[1] == 0x44 && data[2] == 0x33) ||
            (data[0] == 0xFF && (data[1] & 0xE0) == 0xE0))
        {
            return ("mp3", "audio/mpeg", false);
        }

        // M4A / MP4 ISO Base Media: bytes 4..7 == "ftyp"
        if (data.Length >= 8 && data[4] == 0x66 && data[5] == 0x74 && data[6] == 0x79 && data[7] == 0x70)
            return ("m4a", "audio/mp4", false);

        // PDF: %PDF-
        if (data.Length >= 5 && data[0] == 0x25 && data[1] == 0x50 && data[2] == 0x44 && data[3] == 0x46 && data[4] == 0x2D)
            return ("pdf", "application/pdf", false);

        // DOCX (ZIP): PK 03 04
        if (data[0] == 0x50 && data[1] == 0x4B && data[2] == 0x03 && data[3] == 0x04)
        {
            var ext = Path.GetExtension(fileName ?? "").ToLowerInvariant();
            if (ext == ".docx")
                return ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", false);
        }

        return null;
    }
}
