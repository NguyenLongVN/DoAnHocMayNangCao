using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Domain;
using Modules.Classroom.Infrastructure;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class QuestionBankSubjectAccessTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage resp)
    {
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.IsSuccessStatusCode, $"Expected 2xx, got {(int)resp.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    private static async Task<Guid> CreateClassAsync(HttpClient teacher, Guid subjectId, string name)
    {
        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId,
            name
        }));
        return cls.GetProperty("id").GetGuid();
    }

    private static async Task<int> GetClassRowVersionAsync(HttpClient teacher, Guid classId)
    {
        var cls = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/classes/{classId}"));
        return cls.GetProperty("rowVersion").GetInt32();
    }

    private static async Task<Guid> CreateTopicAsync(HttpClient client, Guid subjectId, string name, string slug)
    {
        var topic = await ReadJsonAsync(await client.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId,
            parentId = (Guid?)null,
            name,
            slug,
            sortOrder = 1
        }));
        return topic.GetProperty("id").GetGuid();
    }

    private static object BuildSingleQuestionPayload(Guid classId, Guid subjectId, Guid topicId, string content, string? visibility = null) => new
    {
        classId,
        subjectId,
        type = "SINGLE",
        content,
        difficulty = 1,
        visibility,
        options = new[]
        {
            new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
            new { label = "B", content = "Sai", isCorrect = false, position = 2 }
        },
        topics = new[] { new { topicId, weight = 1.00m } }
    };

    private async Task AddClassMemberAsync(Guid classId, Guid userId, string role, string status)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
        var existing = await db.ClassMembers.FirstOrDefaultAsync(m => m.ClassId == classId && m.UserId == userId);
        if (existing is not null)
        {
            existing.Role = role;
            existing.Status = status;
        }
        else
        {
            db.ClassMembers.Add(new ClassMember
            {
                ClassId = classId,
                UserId = userId,
                Role = role,
                Status = status,
                JoinedAt = status == "ACTIVE" ? DateTimeOffset.UtcNow : null
            });
        }
        await db.SaveChangesAsync();
    }

    private async Task ReassignClassTeacherMemberAsync(Guid classId, Guid newTeacherUserId)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
        var teacherRow = await db.ClassMembers.SingleAsync(m => m.ClassId == classId && m.Role == "TEACHER");
        teacherRow.UserId = newTeacherUserId;
        await db.SaveChangesAsync();
    }

    private static async Task<HttpResponseMessage> PostImportFakeAsync(HttpClient client)
    {
        using var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(Encoding.UTF8.GetBytes("not a zip"));
        fileContent.Headers.ContentType = MediaTypeHeaderValue.Parse("application/octet-stream");
        form.Add(fileContent, "file", "fake.docx");
        return await client.PostAsync("/api/v1/questions/import-document", form);
    }

    [Fact]
    public async Task Admin_SeesAllSubjectsWritable_AndCanCrudQuestionsAndTopics()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qba_adm_{tag}@gmail.com", "ADMIN");

        var mine = await ReadJsonAsync(await admin.GetAsync("/api/v1/subjects?mine=true"));
        var items = mine.EnumerateArray().ToList();
        Assert.Contains(items, s => s.GetProperty("id").GetGuid() == SubjectConfiguration.CsSubjectId && s.GetProperty("canWrite").GetBoolean());
        Assert.Contains(items, s => s.GetProperty("id").GetGuid() == SubjectConfiguration.MathSubjectId && s.GetProperty("canWrite").GetBoolean());

        var adminClassId = await CreateClassAsync(admin, SubjectConfiguration.MathSubjectId, $"Adm Class {tag}");
        var topicId = await CreateTopicAsync(admin, SubjectConfiguration.MathSubjectId, $"AdmTopic {tag}", $"adm-topic-{tag}");
        var created = await ReadJsonAsync(await admin.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(adminClassId, SubjectConfiguration.MathSubjectId, topicId, $"Adm Q {tag}", "SHARED")));
        var qId = created.GetProperty("id").GetGuid();
        var rv = created.GetProperty("rowVersion").GetInt32();
        Assert.Equal("PRIVATE", created.GetProperty("visibility").GetString());

        var detail = await ReadJsonAsync(await admin.GetAsync($"/api/v1/questions/{qId}"));
        Assert.True(detail.GetProperty("canWrite").GetBoolean());
        Assert.True(detail.GetProperty("canEdit").GetBoolean());

        var patched = await admin.PatchAsJsonAsync($"/api/v1/questions/{qId}", new
        {
            type = "SINGLE",
            content = $"Adm Q Updated {tag}",
            difficulty = 2,
            rowVersion = rv,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.OK, patched.StatusCode);

        var deleted = await admin.DeleteAsync($"/api/v1/questions/{qId}");
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
    }

    [Fact]
    public async Task ActiveOwnerAndCoTeacher_CanWriteSubject_WhileClassBankStaysIsolated()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbc_adm_{tag}@gmail.com", "ADMIN");
        var (owner, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbc_own_{tag}@gmail.com", "TEACHER");
        var (coTeacher, coTeacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"qbc_co_{tag}@gmail.com", "TEACHER");

        var classId = await CreateClassAsync(owner, SubjectConfiguration.CsSubjectId, $"CS Owner {tag}");
        var secondClassId = await CreateClassAsync(owner, SubjectConfiguration.CsSubjectId, $"CS Assigned {tag}");
        var coClassId = await CreateClassAsync(coTeacher, SubjectConfiguration.CsSubjectId, $"CS CoOwn {tag}");
        // DB enforces uq_class_single_teacher (1 TEACHER row per class). Verify constraint directly.
        var dupTeacherEx = await Assert.ThrowsAsync<DbUpdateException>(() =>
            AddClassMemberAsync(classId, coTeacherId, "TEACHER", "ACTIVE"));
        Assert.Contains("uq_class_single_teacher", dupTeacherEx.InnerException?.Message ?? string.Empty);

        // Assign the single TEACHER membership row of class B to coTeacher (user_id != owner_teacher_id)
        await ReassignClassTeacherMemberAsync(secondClassId, coTeacherId);

        var sharedTopicId = await CreateTopicAsync(admin, SubjectConfiguration.CsSubjectId, $"CoShared {tag}", $"co-shared-{tag}");

        // Owner sees CS with canWrite=true and can CRUD inside own class
        var ownerSubjects = await ReadJsonAsync(await owner.GetAsync("/api/v1/subjects?mine=true"));
        Assert.Contains(ownerSubjects.EnumerateArray(), s =>
            s.GetProperty("id").GetGuid() == SubjectConfiguration.CsSubjectId && s.GetProperty("canWrite").GetBoolean());

        var ownerTopicId = await CreateTopicAsync(owner, SubjectConfiguration.CsSubjectId, $"OwnTopic {tag}", $"own-topic-{tag}");
        var ownerPrereq = await owner.PostAsJsonAsync($"/api/v1/topics/{ownerTopicId}/prerequisites", new
        {
            prerequisiteTopicId = sharedTopicId
        });
        Assert.Equal(HttpStatusCode.Created, ownerPrereq.StatusCode);

        var ownerQ = await ReadJsonAsync(await owner.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(classId, SubjectConfiguration.CsSubjectId, ownerTopicId, $"Owner Private {tag}")));
        var ownerQId = ownerQ.GetProperty("id").GetGuid();
        var ownerQRv = ownerQ.GetProperty("rowVersion").GetInt32();

        // Owner import endpoint passes auth check (400 because fake bytes, not 403)
        Assert.Equal(HttpStatusCode.BadRequest, (await PostImportFakeAsync(owner)).StatusCode);

        // Co-teacher sees CS with canWrite=true, manages own class bank only (100% class-scoped isolation)
        var coSubjects = await ReadJsonAsync(await coTeacher.GetAsync("/api/v1/subjects?mine=true"));
        Assert.Contains(coSubjects.EnumerateArray(), s =>
            s.GetProperty("id").GetGuid() == SubjectConfiguration.CsSubjectId && s.GetProperty("canWrite").GetBoolean());

        Assert.Equal(HttpStatusCode.Forbidden, (await coTeacher.GetAsync($"/api/v1/questions?classId={classId}")).StatusCode);
        var coList = await ReadJsonAsync(await coTeacher.GetAsync($"/api/v1/questions?classId={coClassId}"));
        var coIds = coList.EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToHashSet();
        Assert.DoesNotContain(ownerQId, coIds);

        var coTopicId = await CreateTopicAsync(coTeacher, SubjectConfiguration.CsSubjectId, $"CoTopic {tag}", $"co-topic-{tag}");
        var coQ = await coTeacher.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(coClassId, SubjectConfiguration.CsSubjectId, coTopicId, $"CoTeacher Q {tag}"));
        Assert.Equal(HttpStatusCode.Created, coQ.StatusCode);

        // Co-teacher CANNOT view/edit/delete owner's class question
        Assert.Equal(HttpStatusCode.Forbidden, (await coTeacher.GetAsync($"/api/v1/questions/{ownerQId}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await coTeacher.PatchAsJsonAsync($"/api/v1/questions/{ownerQId}", new
        {
            type = "SINGLE",
            content = "Hijack",
            difficulty = 1,
            rowVersion = ownerQRv,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = ownerTopicId, weight = 1.00m } }
        })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await coTeacher.DeleteAsync($"/api/v1/questions/{ownerQId}")).StatusCode);
    }

    [Fact]
    public async Task InactiveTeacherMember_NoClassTeacher_AndOtherSubjectTeacher_AreBlockedWith403()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (owner, ownerId, _, _) = await factory.CreateAuthenticatedClientAsync($"qbb_own_{tag}@gmail.com", "TEACHER");
        var (removedMember, removedMemberId, _, _) = await factory.CreateAuthenticatedClientAsync($"qbb_rem_{tag}@gmail.com", "TEACHER");
        var (pendingMember, pendingMemberId, _, _) = await factory.CreateAuthenticatedClientAsync($"qbb_pen_{tag}@gmail.com", "TEACHER");
        var (studentRoleTeacher, studentRoleTeacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"qbb_srt_{tag}@gmail.com", "TEACHER");
        var (noClassTeacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbb_none_{tag}@gmail.com", "TEACHER");
        var (csOnlyTeacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbb_cs_{tag}@gmail.com", "TEACHER");

        var mathClassId = await CreateClassAsync(owner, SubjectConfiguration.MathSubjectId, $"Math {tag}");
        var otherMathClassId = await CreateClassAsync(owner, SubjectConfiguration.MathSubjectId, $"Math Check {tag}");
        // DB enforces chk_class_members_teacher_always_active (TEACHER cannot be PENDING/REMOVED). Verify directly.
        await ReassignClassTeacherMemberAsync(otherMathClassId, removedMemberId);
        var pendingConstraintEx = await Assert.ThrowsAsync<DbUpdateException>(() =>
            AddClassMemberAsync(otherMathClassId, removedMemberId, "TEACHER", "PENDING"));
        Assert.Contains("chk_class_members_teacher_always_active", pendingConstraintEx.InnerException?.Message ?? string.Empty);
        var removedConstraintEx = await Assert.ThrowsAsync<DbUpdateException>(() =>
            AddClassMemberAsync(otherMathClassId, removedMemberId, "TEACHER", "REMOVED"));
        Assert.Contains("chk_class_members_teacher_always_active", removedConstraintEx.InnerException?.Message ?? string.Empty);
        // Restore ownership of otherMathClassId back to owner so removedMember has no TEACHER row
        await ReassignClassTeacherMemberAsync(otherMathClassId, ownerId);

        await AddClassMemberAsync(mathClassId, removedMemberId, "STUDENT", "REMOVED");
        await AddClassMemberAsync(mathClassId, pendingMemberId, "STUDENT", "PENDING");
        await AddClassMemberAsync(mathClassId, studentRoleTeacherId, "STUDENT", "ACTIVE");
        await CreateClassAsync(csOnlyTeacher, SubjectConfiguration.CsSubjectId, $"CS Only {tag}");

        var mathTopicId = await CreateTopicAsync(owner, SubjectConfiguration.MathSubjectId, $"MathClassTopic {tag}", $"math-cls-topic-{tag}");
        var mathOwned = await ReadJsonAsync(await owner.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(mathClassId, SubjectConfiguration.MathSubjectId, mathTopicId, $"Math Class Q {tag}")));
        var mathOwnedId = mathOwned.GetProperty("id").GetGuid();

        foreach (var blocked in new[] { removedMember, pendingMember, studentRoleTeacher, noClassTeacher, csOnlyTeacher })
        {
            var mine = await ReadJsonAsync(await blocked.GetAsync("/api/v1/subjects?mine=true"));
            Assert.DoesNotContain(mine.EnumerateArray(), s => s.GetProperty("id").GetGuid() == SubjectConfiguration.MathSubjectId);

            Assert.Equal(HttpStatusCode.Forbidden, (await blocked.GetAsync($"/api/v1/subjects/{SubjectConfiguration.MathSubjectId}/topics")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await blocked.GetAsync($"/api/v1/topics?subjectId={SubjectConfiguration.MathSubjectId}")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await blocked.GetAsync($"/api/v1/questions?classId={mathClassId}")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await blocked.GetAsync($"/api/v1/questions/{mathOwnedId}")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await blocked.PostAsJsonAsync(
                "/api/v1/questions",
                BuildSingleQuestionPayload(mathClassId, SubjectConfiguration.MathSubjectId, mathTopicId, "Forbidden Q"))).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await blocked.PostAsJsonAsync("/api/v1/topics", new
            {
                subjectId = SubjectConfiguration.MathSubjectId,
                name = "Forbidden Topic",
                slug = $"fb-{tag}"
            })).StatusCode);
        }

        // Teacher with zero active classes also gets 403 on import-document
        Assert.Equal(HttpStatusCode.Forbidden, (await PostImportFakeAsync(noClassTeacher)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostImportFakeAsync(removedMember)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostImportFakeAsync(pendingMember)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostImportFakeAsync(studentRoleTeacher)).StatusCode);

        // No-class teacher sees empty ?mine=true
        var emptyMine = await ReadJsonAsync(await noClassTeacher.GetAsync("/api/v1/subjects?mine=true"));
        Assert.Empty(emptyMine.EnumerateArray());
    }

    [Fact]
    public async Task ArchivedOnlySubject_IsReadOnly_AndActivePlusArchived_IsWritable()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qba_arch_{tag}@gmail.com", "TEACHER");

        var classId = await CreateClassAsync(teacher, SubjectConfiguration.MathSubjectId, $"Math Arch {tag}");
        var t1 = await CreateTopicAsync(teacher, SubjectConfiguration.MathSubjectId, $"ArchT1 {tag}", $"arch-t1-{tag}");
        var t2 = await CreateTopicAsync(teacher, SubjectConfiguration.MathSubjectId, $"ArchT2 {tag}", $"arch-t2-{tag}");

        var q = await ReadJsonAsync(await teacher.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(classId, SubjectConfiguration.MathSubjectId, t1, $"Arch Q {tag}")));
        var qId = q.GetProperty("id").GetGuid();
        var rv = q.GetProperty("rowVersion").GetInt32();

        // Archive the sole class in MATH
        var classRv = await GetClassRowVersionAsync(teacher, classId);
        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/classes/{classId}", new
        {
            status = "ARCHIVED",
            rowVersion = classRv
        }));

        // ?mine=true still contains MATH with canWrite=false
        var mine = await ReadJsonAsync(await teacher.GetAsync("/api/v1/subjects?mine=true"));
        var mathEntry = mine.EnumerateArray().Single(s => s.GetProperty("id").GetGuid() == SubjectConfiguration.MathSubjectId);
        Assert.False(mathEntry.GetProperty("canWrite").GetBoolean());

        // Reading topics, class question list, and detail still returns 200 with canEdit=false, canWrite=false
        Assert.Equal(HttpStatusCode.OK, (await teacher.GetAsync($"/api/v1/subjects/{SubjectConfiguration.MathSubjectId}/topics")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await teacher.GetAsync($"/api/v1/questions?classId={classId}")).StatusCode);
        var detail = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/questions/{qId}"));
        Assert.False(detail.GetProperty("canEdit").GetBoolean());
        Assert.False(detail.GetProperty("canWrite").GetBoolean());

        // Writes against archived class are blocked with 409 CLASS_ARCHIVED; subject topic writes are blocked with 403
        Assert.Equal(HttpStatusCode.Conflict, (await teacher.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(classId, SubjectConfiguration.MathSubjectId, t1, "Should Fail"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await teacher.PatchAsJsonAsync($"/api/v1/questions/{qId}", new
        {
            type = "SINGLE",
            content = "Should Fail",
            difficulty = 1,
            rowVersion = rv,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = t1, weight = 1.00m } }
        })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await teacher.DeleteAsync($"/api/v1/questions/{qId}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = "Blocked Arch Topic",
            slug = $"blk-{tag}"
        })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await teacher.PostAsJsonAsync($"/api/v1/topics/{t2}/prerequisites", new
        {
            prerequisiteTopicId = t1
        })).StatusCode);

        // Creating another ACTIVE class in the same subject restores canWrite=true for that subject & allows creating in the active class
        var activeClassId = await CreateClassAsync(teacher, SubjectConfiguration.MathSubjectId, $"Math Active {tag}");
        var mineAfter = await ReadJsonAsync(await teacher.GetAsync("/api/v1/subjects?mine=true"));
        var mathAfter = mineAfter.EnumerateArray().Single(s => s.GetProperty("id").GetGuid() == SubjectConfiguration.MathSubjectId);
        Assert.True(mathAfter.GetProperty("canWrite").GetBoolean());

        var activeQ = await teacher.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(activeClassId, SubjectConfiguration.MathSubjectId, t1, $"Active Q {tag}"));
        Assert.Equal(HttpStatusCode.Created, activeQ.StatusCode);
    }

    [Fact]
    public async Task TopicFromWrongSubject_IsRejectedWith400_ForTeacherAndAdmin()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (admin, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbm_adm_{tag}@gmail.com", "ADMIN");
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbm_t_{tag}@gmail.com", "TEACHER");

        var csClassId = await CreateClassAsync(teacher, SubjectConfiguration.CsSubjectId, $"CS {tag}");
        var csAdminClassId = await CreateClassAsync(admin, SubjectConfiguration.CsSubjectId, $"CS Adm {tag}");
        var csTopicId = await CreateTopicAsync(admin, SubjectConfiguration.CsSubjectId, $"CS T {tag}", $"cs-t-{tag}");
        var mathTopicId = await CreateTopicAsync(admin, SubjectConfiguration.MathSubjectId, $"Math T {tag}", $"math-t-{tag}");

        // Create with mismatched topic -> 400 or 422
        var teacherCreateResp = await teacher.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(csClassId, SubjectConfiguration.CsSubjectId, mathTopicId, "Wrong topic teacher"));
        Assert.True(teacherCreateResp.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity);
        var adminCreateResp = await admin.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(csAdminClassId, SubjectConfiguration.CsSubjectId, mathTopicId, "Wrong topic admin"));
        Assert.True(adminCreateResp.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity);

        // Valid create, then PATCH with mismatched topic -> 400
        var created = await ReadJsonAsync(await teacher.PostAsJsonAsync(
            "/api/v1/questions",
            BuildSingleQuestionPayload(csClassId, SubjectConfiguration.CsSubjectId, csTopicId, $"Valid Q {tag}")));
        var qId = created.GetProperty("id").GetGuid();
        var rv = created.GetProperty("rowVersion").GetInt32();

        Assert.Equal(HttpStatusCode.BadRequest, (await teacher.PatchAsJsonAsync($"/api/v1/questions/{qId}", new
        {
            type = "SINGLE",
            content = "Switch to wrong topic",
            difficulty = 1,
            rowVersion = rv,
            options = new[]
            {
                new { label = "A", content = "Đúng", isCorrect = true, position = 1 },
                new { label = "B", content = "Sai", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId = mathTopicId, weight = 1.00m } }
        })).StatusCode);
    }

    [Fact]
    public async Task Student_KeepsReadingTopics_AndStaysForbiddenFromQuestionBank()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"qbs_s_{tag}@gmail.com");

        Assert.Equal(HttpStatusCode.OK, (await student.GetAsync($"/api/v1/subjects/{SubjectConfiguration.CsSubjectId}/topics")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await student.GetAsync($"/api/v1/topics?subjectId={SubjectConfiguration.CsSubjectId}")).StatusCode);

        Assert.Equal(HttpStatusCode.Forbidden, (await student.GetAsync($"/api/v1/questions?subjectId={SubjectConfiguration.CsSubjectId}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await student.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.CsSubjectId,
            name = "Student Topic",
            slug = $"st-{tag}"
        })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostImportFakeAsync(student)).StatusCode);
    }
}
