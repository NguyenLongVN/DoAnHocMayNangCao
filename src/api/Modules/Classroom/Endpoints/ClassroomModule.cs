using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Application;
using Modules.Classroom.Infrastructure;
using Shared.Kernel.Authorization;
using Shared.Kernel.Concurrency;
using Shared.Kernel.Contracts;

namespace Modules.Classroom;

public static class ClassroomModule
{
    public static IServiceCollection AddClassroomModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddDbContext<ClassroomDbContext>((sp, options) =>
        {
            options.UseNpgsql(configuration.GetConnectionString("DefaultConnection"))
                   .UseSnakeCaseNamingConvention();
            options.AddInterceptors(sp.GetRequiredService<ConcurrencySaveChangesInterceptor>());
        });

        services.AddScoped<IClassMembershipChecker, ClassMembershipChecker>();
        var storageProvider = (configuration["Storage:Provider"] ?? "Local").Trim();
        if (string.Equals(storageProvider, "R2", StringComparison.OrdinalIgnoreCase))
        {
            R2ObjectStorageService.ParseAndValidateOptions(configuration);
            services.AddSingleton<R2ObjectStorageService>();
            services.AddSingleton<IObjectStorageService>(sp => sp.GetRequiredService<R2ObjectStorageService>());
        }
        else if (string.Equals(storageProvider, "Local", StringComparison.OrdinalIgnoreCase))
        {
            services.AddSingleton<LocalPresignedObjectStorageService>();
            services.AddSingleton<IObjectStorageService>(sp => sp.GetRequiredService<LocalPresignedObjectStorageService>());
        }
        else
        {
            throw new InvalidOperationException($"Unsupported Storage:Provider '{storageProvider}'. Expected 'Local' or 'R2'.");
        }
        services.AddScoped<MagicBytesScanJob>();
        services.AddScoped<ClassService>();
        services.AddScoped<MaterialAndAssignmentService>();

        return services;
    }

    public static IEndpointRouteBuilder MapClassroomEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var classGroup = endpoints.MapGroup("/api/v1/classes")
            .WithTags("Classroom")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        classGroup.MapPost("/", async (CreateClassRequest req, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            var created = await svc.CreateClassAsync(http.User.GetUserId(), http.User.GetSystemRole(), req, ct);
            return Results.Created($"/api/v1/classes/{created.Id}", created);
        }).RequireAuthorization(PolicyNames.RequireUser);

        classGroup.MapGet("/", async (bool? ownedOnly, string? search, string? keyword, string? status,
            Guid? subjectId, Guid? teacherId, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            var isAdmin = string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);
            if (isAdmin)
            {
                // A client-supplied teacher filter cannot widen the personal teaching scope.
                var owner = ownedOnly == true ? userId : teacherId;
                return Results.Ok(await svc.GetAllClassesForAdminAsync(userId, search ?? keyword, status, subjectId, owner, ct));
            }
            return Results.Ok(await svc.GetMyClassesAsync(userId, ownedOnly ?? false, ct));
        }).RequireAuthorization(PolicyNames.RequireUser);

        classGroup.MapGet("/teachers", async (ClassService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetClassTeachersAsync(ct)))
            .RequireAuthorization(PolicyNames.RequireAdmin);

        classGroup.MapGet("/admin-summary", async (ClassService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetAdminClassesSummaryAsync(ct)))
            .RequireAuthorization(PolicyNames.RequireAdmin);

        classGroup.MapDelete("/{classId:guid}/join-request", async (Guid classId, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            await svc.CancelRequestAsync(classId, http.User.GetUserId(), ct);
            return Results.NoContent();
        }).RequireAuthorization(PolicyNames.RequireUser);

        // Only this owner/admin transition may write to an archived class.
        endpoints.MapPost("/api/v1/classes/{classId:guid}/restore", async (Guid classId, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            var isAdmin = string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);
            return Results.Ok(await svc.RestoreAsync(classId, http.User.GetUserId(), isAdmin, ct));
        }).RequireAuthorization(PolicyNames.RequireClassTeacher);

        classGroup.MapGet("/{classId:guid}", async (Guid classId, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            var cls = await svc.GetClassDetailAsync(classId, http.User.GetSystemRole() == SystemRoles.Admin, ct);
            return cls is null ? Results.NotFound() : Results.Ok(cls);
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        classGroup.MapPatch("/{classId:guid}", async (Guid classId, UpdateClassRequest req, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            var isAdmin = string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);
            return Results.Ok(await svc.UpdateClassAsync(classId, http.User.GetUserId(), isAdmin, req, ct));
        }).WithMetadata(new AllowArchivedClassEdit()).RequireAuthorization(PolicyNames.RequireClassTeacher);

        classGroup.MapPut("/{classId:guid}", async (Guid classId, UpdateClassRequest req, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            var isAdmin = string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);
            return Results.Ok(await svc.UpdateClassAsync(classId, http.User.GetUserId(), isAdmin, req, ct));
        }).WithMetadata(new AllowArchivedClassEdit()).RequireAuthorization(PolicyNames.RequireClassTeacher);

        classGroup.MapPost("/{classId:guid}/join-code/rotate", async (Guid classId, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            var isAdmin = string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);
            return Results.Ok(await svc.RotateJoinCodeAsync(classId, http.User.GetUserId(), isAdmin, ct));
        }).RequireAuthorization(PolicyNames.RequireClassTeacher);

        classGroup.MapPost("/join", async (JoinClassRequest req, HttpContext http, ClassService svc, CancellationToken ct) =>
            Results.Ok(await svc.JoinByCodeAsync(http.User.GetUserId(), http.User.GetSystemRole(), req.JoinCode, ct)))
            .RequireAuthorization(PolicyNames.RequireUser);

        classGroup.MapGet("/{classId:guid}/members", async (Guid classId, HttpContext http, ClassService svc, CancellationToken ct) =>
        {
            var isAdmin = string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);
            return Results.Ok(await svc.GetMembersAsync(classId, http.User.GetUserId(), isAdmin, ct));
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        classGroup.MapPatch("/{classId:guid}/members/{memberId:guid}", async (
            Guid classId,
            Guid memberId,
            UpdateMemberRequest req,
            HttpContext http,
            ClassService svc,
            CancellationToken ct) =>
        {
            var isAdmin = string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);
            return Results.Ok(await svc.UpdateMemberAsync(classId, memberId, http.User.GetUserId(), isAdmin, req.Action, ct));
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        // Materials within Class
        classGroup.MapPost("/{classId:guid}/materials", async (
            Guid classId,
            CreateMaterialRequest req,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateMaterialAsync(classId, http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/materials/{created.Id}", created);
        }).RequireAuthorization(PolicyNames.RequireClassTeacher);

        classGroup.MapGet("/{classId:guid}/materials", async (Guid classId, HttpContext http, ClassroomDbContext db, CancellationToken ct) =>
        {
            var educator = http.User.GetSystemRole() is SystemRoles.Admin or SystemRoles.Teacher;
            return Results.Ok(await db.Materials.AsNoTracking()
                .Where(m => m.ClassId == classId && m.IsActive && (educator || m.IsPublished))
                .OrderByDescending(m => m.CreatedAt)
                .ToListAsync(ct));
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        classGroup.MapPost("/{classId:guid}/materials/suggest-topics", async (
            Guid classId,
            SuggestMaterialTopicsRequest req,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.SuggestMaterialTopicsAsync(classId, req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        // Assignments within Class
        classGroup.MapPost("/{classId:guid}/assignments", async (
            Guid classId,
            CreateAssignmentRequest req,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
        {
            var created = await svc.CreateAssignmentAsync(classId, http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/assignments/{created.Id}", created);
        }).RequireAuthorization(PolicyNames.RequireClassTeacher);

        classGroup.MapGet("/{classId:guid}/assignments", async (
            Guid classId,
            string? assignmentType,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
        {
            return Results.Ok(await svc.ListClassAssignmentsAsync(classId, http.User.GetUserId(), assignmentType, ct));
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        // Uploads (Presign + Local S3-compatible presigned handler)
        var uploadsGroup = endpoints.MapGroup("/api/v1/uploads").WithTags("Uploads");

        uploadsGroup.MapPost("/presign", async (
            PresignUploadRequest req,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
        {
            var isAdmin = string.Equals(http.User.GetSystemRole(), SystemRoles.Admin, StringComparison.OrdinalIgnoreCase);
            return Results.Ok(await svc.PresignUploadAsync(http.User.GetUserId(), isAdmin, req, ct));
        }).RequireAuthorization(PolicyNames.RequireUser);

        uploadsGroup.MapPut("/object/{*objectKey}", async (
            string objectKey,
            long exp,
            long max,
            string sig,
            HttpRequest request,
            IServiceProvider sp,
            CancellationToken ct) =>
        {
            var localStorage = sp.GetService<LocalPresignedObjectStorageService>();
            if (localStorage is null)
                return Results.NotFound();

            var decodedKey = Uri.UnescapeDataString(objectKey);
            if (!localStorage.VerifySignature("PUT", decodedKey, exp, max, sig))
                return Results.Unauthorized();

            using var ms = new MemoryStream();
            await request.Body.CopyToAsync(ms, ct);
            if (ms.Length > max)
                return Results.BadRequest(new { error = "Payload exceeds presigned max size." });

            await localStorage.PutRawBytesAsync(decodedKey, ms.ToArray(), request.ContentType ?? "application/octet-stream", ct);
            return Results.Ok(new { objectKey = decodedKey, size = ms.Length });
        });

        uploadsGroup.MapGet("/object/{*objectKey}", (
            string objectKey,
            long exp,
            string sig,
            IServiceProvider sp) =>
        {
            var localStorage = sp.GetService<LocalPresignedObjectStorageService>();
            if (localStorage is null)
                return Results.NotFound();

            var decodedKey = Uri.UnescapeDataString(objectKey);
            if (!localStorage.VerifySignature("GET", decodedKey, exp, null, sig))
                return Results.Unauthorized();

            return localStorage.TryGetRawBytes(decodedKey, out var data, out var contentType)
                ? Results.File(data, contentType)
                : Results.NotFound();
        });

        async Task<IResult> UploadImage(Guid classId, IFormFile file, IConfiguration config,
            IObjectStorageService storage, HttpContext http, ClassroomDbContext db, CancellationToken ct)
        {
            var submission = http.Request.Path.Value!.TrimEnd('/').EndsWith("/submission-images", StringComparison.OrdinalIgnoreCase);
            var userId = http.User.GetUserId();
            if (submission && !await db.ClassMembers.AnyAsync(m => m.ClassId == classId && m.UserId == userId
                && m.Role == "STUDENT" && m.Status == "ACTIVE", ct)) return Results.Forbid();
            var maxBytes = config.GetValue<long?>("Uploads:MaxQuestionImageBytes") ?? 5L * 1024 * 1024;
            if (file.Length <= 0 || file.Length > maxBytes)
                return Results.BadRequest(new { errorCode = "VALIDATION_ERROR", message = $"Dung lượng ảnh phải từ 1 byte đến {maxBytes / (1024 * 1024)} MB." });

            using var ms = new MemoryStream();
            await file.CopyToAsync(ms, ct);
            var bytes = ms.ToArray();

            var detected = MagicBytesScanJob.DetectSafeImageFormat(bytes, file.ContentType);
            if (detected is null)
                return Results.BadRequest(new { errorCode = "VALIDATION_ERROR", message = "Chỉ hỗ trợ ảnh PNG, JPG/JPEG hoặc WebP hợp lệ (không hỗ trợ SVG/HTML)." });

            var folder = submission ? $"submission-image/{userId}" : "question-image";
            var objectKey = $"uploads/{classId}/{folder}/{Guid.NewGuid():N}.{detected.Value.Extension}";
            await storage.PutRawBytesAsync(objectKey, bytes, detected.Value.MimeType, ct);

            return Results.Ok(new
            {
                objectKey,
                mimeType = detected.Value.MimeType,
                sizeBytes = bytes.LongLength
            });
        }
        classGroup.MapPost("/{classId:guid}/question-images", UploadImage)
            .DisableAntiforgery().RequireAuthorization(PolicyNames.RequireClassTeacher);
        classGroup.MapPost("/{classId:guid}/submission-images", UploadImage)
            .DisableAntiforgery().RequireAuthorization(PolicyNames.RequireClassMember);

        classGroup.MapGet("/{classId:guid}/question-images", async (
            Guid classId,
            string objectKey,
            HttpContext http,
            ClassroomDbContext db,
            IObjectStorageService storage,
            CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            var allowed = objectKey.StartsWith($"uploads/{classId}/question-image/", StringComparison.Ordinal)
                || objectKey.StartsWith($"uploads/{classId}/submission-image/{userId}/", StringComparison.Ordinal)
                || (objectKey.StartsWith($"uploads/{classId}/submission-image/", StringComparison.Ordinal)
                    && (http.User.GetSystemRole() == SystemRoles.Admin || await db.Classes.AnyAsync(c => c.Id == classId && c.OwnerTeacherId == userId, ct)));
            if (!allowed || objectKey.Contains("..") || objectKey.Contains('\\'))
            {
                return Results.Forbid();
            }

            var loaded = await storage.TryReadBytesAsync(objectKey, ct);
            if (loaded is null)
                return Results.NotFound();

            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            http.Response.Headers["Cache-Control"] = "private, max-age=300";
            return Results.File(loaded.Value.Content, loaded.Value.ContentType);
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        classGroup.MapGet("/{classId:guid}/files", async (
            Guid classId,
            string objectKey,
            HttpContext http,
            ClassroomDbContext db,
            IObjectStorageService storage,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(objectKey) ||
                !objectKey.StartsWith($"uploads/{classId}/", StringComparison.Ordinal) ||
                objectKey.Contains("/submission-image/", StringComparison.OrdinalIgnoreCase) ||
                objectKey.Contains("/submission/", StringComparison.OrdinalIgnoreCase) || objectKey.Contains('\\') ||
                objectKey.Contains("..", StringComparison.Ordinal))
            {
                return Results.Forbid();
            }

            var student = http.User.GetSystemRole() == SystemRoles.Student;
            if (await db.Materials.AnyAsync(m => m.StorageKey == objectKey &&
                (m.ScanStatus != "CLEAN" || !m.IsActive || (student && !m.IsPublished)), ct))
                return Results.Forbid();
            var loaded = await storage.TryReadBytesAsync(objectKey, ct);
            if (loaded is null)
                return Results.NotFound();

            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            http.Response.Headers["Cache-Control"] = "private, max-age=300";
            return Results.File(loaded.Value.Content, loaded.Value.ContentType);
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        // Materials download (anti-IDOR)
        var materials = endpoints.MapGroup("/api/v1/materials/{materialId:guid}")
            .WithTags("Classroom")
            .RequireAuthorization(PolicyNames.RequireClassTeacher)
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();
        materials.MapMethods("/", ["PUT", "PATCH"], async (Guid materialId, HttpContext http,
            EditMaterialRequest req, MaterialAndAssignmentService svc, CancellationToken ct) =>
            Results.Ok(await svc.ChangeMaterialAsync(materialId, http.User.GetUserId(), "MATERIAL_UPDATED", req, ct)));
        materials.MapPost("/revoke", async (Guid materialId, HttpContext http, MaterialAndAssignmentService svc, CancellationToken ct) =>
            Results.Ok(await svc.ChangeMaterialAsync(materialId, http.User.GetUserId(), "MATERIAL_REVOKED", null, ct)));
        materials.MapPost("/publish", async (Guid materialId, HttpContext http, MaterialAndAssignmentService svc, CancellationToken ct) =>
            Results.Ok(await svc.ChangeMaterialAsync(materialId, http.User.GetUserId(), "MATERIAL_PUBLISHED", null, ct)));
        materials.MapDelete("/", async (Guid materialId, HttpContext http, MaterialAndAssignmentService svc, CancellationToken ct) =>
        {
            await svc.ChangeMaterialAsync(materialId, http.User.GetUserId(), "MATERIAL_DELETED", null, ct);
            return Results.NoContent();
        });

        endpoints.MapGet("/api/v1/materials/{materialId:guid}/download", async (
            Guid materialId, HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetMaterialDownloadUrlAsync(materialId, http.User.GetSystemRole() is SystemRoles.Admin or SystemRoles.Teacher, ct)))
            .WithTags("Classroom")
            .RequireAuthorization(PolicyNames.RequireClassMember);

        // Assignments & Submissions (anti-IDOR)
        var assignGroup = endpoints.MapGroup("/api/v1/assignments")
            .WithTags("Assignments")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>();

        assignGroup.MapGet("/{assignmentId:guid}", async (
            Guid assignmentId,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetAssignmentDetailAsync(assignmentId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        assignGroup.MapPut("/{assignmentId:guid}/questions", async (
            Guid assignmentId,
            HttpContext http,
            SyncAssignmentQuestionsRequest req,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.SyncAssignmentQuestionsAsync(assignmentId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        assignGroup.MapGet("/{assignmentId:guid}/my-work", async (
            Guid assignmentId,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetStudentWorkAsync(assignmentId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        assignGroup.MapPut("/{assignmentId:guid}/draft", async (
            Guid assignmentId,
            SaveAssignmentDraftRequest req,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.SaveDraftAsync(assignmentId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        assignGroup.MapPost("/{assignmentId:guid}/submit-answers", async (
            Guid assignmentId,
            SubmitAssignmentAnswersRequest req,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.SubmitQuestionAnswersAsync(assignmentId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassMember);

        assignGroup.MapGet("/{assignmentId:guid}/overview", async (
            Guid assignmentId,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetAssignmentOverviewAsync(assignmentId, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        assignGroup.MapPatch("/{assignmentId:guid}", async (
            Guid assignmentId,
            HttpContext http,
            UpdateAssignmentRequest req,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.UpdateAssignmentAsync(assignmentId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        assignGroup.MapPut("/{assignmentId:guid}", async (
            Guid assignmentId,
            HttpContext http,
            UpdateAssignmentRequest req,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.UpdateAssignmentAsync(assignmentId, http.User.GetUserId(), req, ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        assignGroup.MapPost("/{assignmentId:guid}/revoke", async (
            Guid assignmentId,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.RevokeAssignmentAsync(assignmentId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        assignGroup.MapPost("/{assignmentId:guid}/publish", async (
            Guid assignmentId,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.PublishAssignmentAsync(assignmentId, http.User.GetUserId(), ct)))
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        assignGroup.MapDelete("/{assignmentId:guid}", async (
            Guid assignmentId,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
        {
            await svc.DeleteAssignmentAsync(assignmentId, http.User.GetUserId(), ct);
            return Results.NoContent();
        }).RequireAuthorization(PolicyNames.RequireClassTeacher);

        assignGroup.MapPost("/{assignmentId:guid}/submissions", async (
            Guid assignmentId,
            SubmitAssignmentRequest req,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
        {
            var created = await svc.SubmitAssignmentAsync(assignmentId, http.User.GetUserId(), req, ct);
            return Results.Created($"/api/v1/submissions/{created.Id}", created);
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        assignGroup.MapGet("/{assignmentId:guid}/submissions", async (
            Guid assignmentId,
            HttpContext http,
            ClassroomDbContext db,
            CancellationToken ct) =>
        {
            var userId = http.User.GetUserId();
            var isTeacher = http.User.GetSystemRole() == SystemRoles.Admin || await (
                from a in db.Assignments.AsNoTracking()
                join cm in db.ClassMembers.AsNoTracking() on a.ClassId equals cm.ClassId
                where a.Id == assignmentId && cm.UserId == userId && cm.Status == "ACTIVE" && cm.Role == "TEACHER"
                select cm.Id
            ).AnyAsync(ct);

            var query = db.Submissions.AsNoTracking().Where(s => s.AssignmentId == assignmentId);
            if (!isTeacher)
            {
                var assignment = await db.Assignments.AsNoTracking()
                    .FirstOrDefaultAsync(a => a.Id == assignmentId && a.IsActive, ct);
                if (assignment is null)
                    return Results.Ok(Array.Empty<Modules.Classroom.Domain.Submission>());
                if (string.Equals(assignment.AssignmentType, "EXAM", StringComparison.OrdinalIgnoreCase))
                    throw new Shared.Kernel.Exceptions.ForbiddenException("Học sinh không được xem lịch sử hoặc kết quả bài kiểm tra.");

                var submissions = await query
                    .Where(s => s.StudentId == userId)
                    .OrderByDescending(s => s.Version)
                    .ToListAsync(ct);

                foreach (var s in submissions)
                {
                    var allowScore = MaterialAndAssignmentService.CanShowResult(assignment, s);
                    if (!allowScore)
                    {
                        s.Score = null;
                        s.Feedback = null;
                    }
                    s.GradesPublished = allowScore;
                }

                return Results.Ok(submissions);
            }

            return Results.Ok(await query.OrderByDescending(s => s.Version).ToListAsync(ct));
        }).RequireAuthorization(PolicyNames.RequireClassMember);

        endpoints.MapGet("/api/v1/submissions/{submissionId:guid}/download", async (
            Guid submissionId, Guid? answerId, MaterialAndAssignmentService svc, CancellationToken ct) =>
            Results.Ok(await svc.DownloadSubmissionAsync(submissionId, answerId, ct)))
            .WithTags("Assignments")
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        endpoints.MapPut("/api/v1/submissions/{submissionId:guid}/grade", async (
            Guid submissionId,
            GradeSubmissionRequest req,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GradeSubmissionAsync(submissionId, http.User.GetUserId(), req, ct)))
            .WithTags("Assignments")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>()
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        endpoints.MapPut("/api/v1/submissions/{submissionId:guid}/grade-answers", async (
            Guid submissionId,
            GradeSubmissionAnswersRequest req,
            HttpContext http,
            MaterialAndAssignmentService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GradeSubmissionAnswersAsync(submissionId, http.User.GetUserId(), req, ct)))
            .WithTags("Assignments")
            .AddEndpointFilter<ArchivedClassReadOnlyEndpointFilter>()
            .RequireAuthorization(PolicyNames.RequireClassTeacher);

        endpoints.MapGet("/api/v1/admin/classes", async (
            string? search,
            string? status,
            Guid? subjectId,
            Guid? teacherId,
            int? page,
            int? pageSize,
            ClassService svc,
            CancellationToken ct) =>
            Results.Ok(await svc.GetAdminClassesAsync(search, status, subjectId, teacherId, page ?? 1, pageSize ?? 12, ct)))
            .WithTags("Admin")
            .RequireAuthorization(PolicyNames.RequireAdmin);

        return endpoints;
    }
}
