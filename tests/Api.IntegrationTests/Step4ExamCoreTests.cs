using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Modules.Classroom.Infrastructure.Configurations;
using Modules.LearningPath.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Modules.LearningPath.Domain;
using Modules.Classroom.Domain;
using Modules.Classroom.Infrastructure;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed partial class Step4ExamCoreTests(TestWebAppFactory factory)
{
    [Fact]
    public async Task StartAndStateResponses_ContainZeroAnswerKeyFields()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_t1_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_s1_{tag}@gmail.com");

        var (classId, _, qSingleId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, qSingleId, 10m);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var startRaw = await startRes.Content.ReadAsStringAsync();

        AssertNoSecretKeys(startRaw);

        var attemptId = JsonDocument.Parse(startRaw).RootElement.GetProperty("attemptId").GetGuid();
        var stateRes = await student.GetAsync($"/api/v1/attempts/{attemptId}/state");
        stateRes.EnsureSuccessStatusCode();
        var stateRaw = await stateRes.Content.ReadAsStringAsync();

        AssertNoSecretKeys(stateRaw);
    }

    [Fact]
    public async Task EditingQuestionAfterAttempt_DoesNotAlterPastAttemptScore()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_t2_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_s2_{tag}@gmail.com");

        var (classId, topicId, qSingleId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, qSingleId, 10m);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var startJson = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        var attemptId = startJson.GetProperty("attemptId").GetGuid();
        var sessionToken = startJson.GetProperty("sessionToken").GetString()!;
        var snap = startJson.GetProperty("questions")[0];
        var snapId = snap.GetProperty("id").GetGuid();
        var correctOptionId = snap.GetProperty("optionsSnapshot").EnumerateArray()
            .First(o => o.GetProperty("content").GetString() == "4")
            .GetProperty("id").GetGuid();

        var saveReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/attempts/{attemptId}/answers");
        saveReq.Headers.Add("X-Exam-Session", sessionToken);
        saveReq.Content = JsonContent.Create(new
        {
            answers = new[]
            {
                new { snapshotId = snapId, selectedOptionIds = new[] { correctOptionId }, textAnswer = (string?)null, clientSeq = 1 }
            }
        });
        var saveRes = await student.SendAsync(saveReq);
        saveRes.EnsureSuccessStatusCode();

        var submitRes = await student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);
        submitRes.EnsureSuccessStatusCode();
        var submitJson = await submitRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(10m, submitJson.GetProperty("finalScore").GetDecimal());

        // Teacher updates question in QuestionBank (flips correct option)
        var patchQ = await teacher.PatchAsJsonAsync($"/api/v1/questions/{qSingleId}", new
        {
            type = "SINGLE",
            content = "Updated stem",
            explanation = "Updated",
            difficulty = 2,
            options = new[]
            {
                new { label = "A", content = "Wrong now", isCorrect = false, position = 1 },
                new { label = "B", content = "Right now", isCorrect = true, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } },
            rowVersion = 1
        });
        patchQ.EnsureSuccessStatusCode();
        var updatedQ = await patchQ.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(2, updatedQ.GetProperty("version").GetInt32());

        // Past attempt score remains 10.00!
        var recheckSubmit = await student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);
        var recheckJson = await recheckSubmit.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(10m, recheckJson.GetProperty("finalScore").GetDecimal());
    }

    [Fact]
    public async Task ConcurrentDoubleSubmit_IsIdempotent_And_CreatesOnlyOneAiJob()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_t3_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"ex_s3_{tag}@gmail.com");

        var (classId, _, qSingleId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quizId = await CreateAndPublishManualQuizAsync(teacher, classId, qSingleId, 10m);

        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var attemptId = (await startRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("attemptId").GetGuid();

        var t1 = student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);
        var t2 = student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null);
        var results = await Task.WhenAll(t1, t2);

        Assert.All(results, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));

        using var scope = factory.Services.CreateScope();
        var lpDb = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var jobCount = await lpDb.AiAnalysisJobs.CountAsync(j => j.AttemptId == attemptId);
        Assert.Equal(1, jobCount);
    }

    private static void AssertNoSecretKeys(string rawJson)
    {
        Assert.DoesNotContain("is_correct", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("isCorrect", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("correct_option_ids", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("correctOptionIds", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("accepted_answers", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("acceptedAnswers", rawJson, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Submit_FinalAnswers_AreAtomicAndRetryConfirmsOnlyPersistedData()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"final_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"final_s{tag}@gmail.com");
        var (classId, _, questionId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quiz = await CreateAndPublishManualQuizAsync(teacher, classId, questionId, 10);
        var state = await Json(await student.PostAsync($"/api/v1/quizzes/{quiz}/attempts", null));
        var url = $"/api/v1/attempts/{state.GetProperty("attemptId")}";
        var sessionToken = state.GetProperty("sessionToken").GetString();
        var question = state.GetProperty("questions")[0];
        var snapshotId = question.GetProperty("id").GetGuid();
        var correct = question.GetProperty("optionsSnapshot").EnumerateArray()
            .Single(o => o.GetProperty("content").GetString() == "4").GetProperty("id").GetGuid();
        var answer = new { snapshotId, selectedOptionIds = new[] { correct }, clientSeq = 5 };
        var invalid = new { snapshotId = Guid.NewGuid(), selectedOptionIds = new[] { correct }, clientSeq = 6 };
        var rejected = await student.PostAsJsonAsync(url + "/submit", new { sessionToken, finalAnswers = new[] { answer, invalid } });
        Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
        var unchanged = await Json(await student.GetAsync(url + "/state"));
        Assert.Equal("IN_PROGRESS", unchanged.GetProperty("status").GetString());
        Assert.Empty(unchanged.GetProperty("savedAnswers").EnumerateArray());
        for (var retry = 0; retry < 2; retry++)
        {
            var result = await Json(await student.PostAsJsonAsync(url + "/submit", new { sessionToken, finalAnswers = new[] { answer } }));
            Assert.Equal(10, result.GetProperty("finalScore").GetDecimal());
            Assert.Equal(1, result.GetProperty("confirmedAnswerCount").GetInt32());
        }
        var conflict = await student.PostAsJsonAsync(url + "/submit", new { sessionToken, finalAnswers = new[] { invalid } });
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
    }

    private static async Task<JsonElement> Json(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{response.StatusCode}: {body}");
        return JsonSerializer.Deserialize<JsonElement>(body);
    }

    [Fact]
    public async Task PracticeAndGraded_AlternateWithSeparateSessionsAndSharedNumbers()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"practice_t{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"practice_s{tag}@gmail.com");
        var (classId, topicId, questionId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        var quiz = await CreateAndPublishManualQuizAsync(teacher, classId, questionId, 10);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var path = new LearningPathEntity { StudentId = studentId, ClassId = classId, Title = "Practice", Status = "PUBLISHED" };
        db.Add(path);
        await db.SaveChangesAsync();
        var item = new LearningPathItem { LearningPathId = path.Id, TopicId = topicId, ItemType = "PRACTICE_QUIZ", TargetQuizId = quiz, PriorityOrder = 1 };
        db.Add(item);
        await db.SaveChangesAsync();
        var graded = $"/api/v1/quizzes/{quiz}/attempts";
        var practice = $"/api/v1/learning-path-items/{item.Id}/practice";
        foreach (var route in new[] { practice, graded, practice, graded })
        {
            var start = await Json(await student.PostAsync(route, null));
            var url = $"/api/v1/attempts/{start.GetProperty("attemptId")}";
            var sessionToken = start.GetProperty("sessionToken").GetString();
            Assert.False(string.IsNullOrEmpty(sessionToken));
            var state = await Json(await student.GetAsync(url + "/state"));
            if (route == practice) Assert.Equal(sessionToken, state.GetProperty("sessionToken").GetString());
            var question = state.GetProperty("questions")[0];
            var option = question.GetProperty("optionsSnapshot").EnumerateArray()
                .Single(o => o.GetProperty("content").GetString() == "4").GetProperty("id").GetGuid();
            var answers = new[] { new { snapshotId = question.GetProperty("id").GetGuid(), selectedOptionIds = new[] { option }, clientSeq = 1 } };
            var save = await Json(await student.PatchAsJsonAsync(url + "/answers", new { sessionToken, answers }));
            Assert.Equal(1, save.GetProperty("saved").GetInt32());
            var result = await Json(await student.PostAsJsonAsync(url + "/submit", new { sessionToken }));
            Assert.Equal(route == practice ? 1m : 10m, result.GetProperty("finalScore").GetDecimal());
        }
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await student.PostAsync(graded, null)).StatusCode);
        var attempts = scope.ServiceProvider.GetRequiredService<Modules.Exam.Infrastructure.ExamDbContext>();
        Assert.Equal(new[] { 1, 2, 3, 4 }, await attempts.QuizAttempts.Where(a => a.QuizId == quiz)
            .OrderBy(a => a.AttemptNumber).Select(a => a.AttemptNumber).ToArrayAsync());
    }

    [Fact]
    public async Task LearningPath_TitleNullItemsAndEdits_PreserveProgressAndValidateTypes()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"lp_t{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"lp_s{tag}@gmail.com");
        var (classId, topicId, _, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<LearningPathDbContext>();
        var path = new LearningPathEntity { StudentId = studentId, ClassId = classId, Title = "A", Status = "PUBLISHED" };
        db.Add(path);
        await db.SaveChangesAsync();
        var types = new[] { "REVIEW_MATERIAL", "PRACTICE_QUIZ", "REMEDIAL_ASSIGNMENT" };
        var items = types.Select((type, i) => new LearningPathItem
        {
            LearningPathId = path.Id, TopicId = topicId, PriorityOrder = i + 1, ItemType = type,
            Status = i == 1 ? "IN_PROGRESS" : "TODO"
        }).ToList();
        db.AddRange(items);
        await db.SaveChangesAsync();
        var completed = await Json(await student.PatchAsJsonAsync($"/api/v1/learning-path-items/{items[0].Id}/status", new { status = "DONE" }));
        var url = $"/api/v1/learning-paths/{path.Id}";
        var title = await Json(await teacher.PatchAsJsonAsync(url, new { title = "B", rowVersion = 1 }));
        var updated = await Json(await teacher.PatchAsJsonAsync(url, new { title = "C", rowVersion = title.GetProperty("rowVersion"), items = (object?)null }));
        var version = updated.GetProperty("rowVersion").GetInt32();
        var bad = await teacher.PatchAsJsonAsync(url, new { title = "D", rowVersion = version, items = new[] { new { topicId, itemType = "ADD" } } });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        await Json(await teacher.PatchAsJsonAsync(url, new
        {
            title = "D", rowVersion = version,
            items = items.Select(i => new { i.Id, i.TopicId, i.ItemType, i.PriorityOrder, reason = "Edited" })
        }));
        var list = await Json(await teacher.GetAsync($"/api/v1/classes/{classId}/learning-paths"));
        var rows = list[0].GetProperty("items");
        Assert.Equal(types, rows.EnumerateArray().Select(row => row.GetProperty("itemType").GetString()));
        var detail = await Json(await student.GetAsync($"/api/v1/classes/{classId}/my-learning-path"));
        var practice = detail.GetProperty("items")[1];
        Assert.Equal("PRACTICE_QUIZ", practice.GetProperty("itemType").GetString());
        Assert.Equal(15, practice.GetProperty("estimatedMinutes").GetInt32());
        Assert.Equal(JsonValueKind.Object, practice.GetProperty("practiceConfig").ValueKind);
        Assert.Equal(items[0].Id, rows[0].GetProperty("id").GetGuid());
        Assert.Equal("COMPLETED", rows[0].GetProperty("status").GetString());
        Assert.Equal(completed.GetProperty("completedAt").GetDateTimeOffset().ToUnixTimeMilliseconds(),
            rows[0].GetProperty("completedAt").GetDateTimeOffset().ToUnixTimeMilliseconds());
        Assert.Equal("IN_PROGRESS", rows[1].GetProperty("status").GetString());
        Assert.Equal("Edited", rows[1].GetProperty("reason").GetString());
    }

    [Fact]
    public async Task Matrix_ExcludesPrivateQuestionsAndRequiresUniqueMatches()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"matrix_t{tag}@gmail.com", "TEACHER");
        var (other, _, _, _) = await factory.CreateAuthenticatedClientAsync($"matrix_o{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"matrix_s{tag}@gmail.com");
        var (classId, topicId, questionId, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        async Task<Guid> Create(int cells)
        {
            var draft = await Json(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
            {
                title = "Matrix", selectionMode = "MATRIX", maxScore = 10, durationMinutes = 10,
                matrix = Enumerable.Repeat(new { topicId, difficulty = 1, count = 1, pointsPerQuestion = 10 / cells }, cells)
            }));
            return draft.GetProperty("id").GetGuid();
        }
        var overlap = await Create(2);
        var publish = $"/api/v1/quizzes/{overlap}/publish";
        var shortage = await teacher.PostAsync(publish, null);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, shortage.StatusCode);
        Assert.Contains("thiếu 1", await shortage.Content.ReadAsStringAsync());
        var otherCls = await Json(await other.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Other Matrix Class {tag}"
        }));
        var otherClassId = otherCls.GetProperty("id").GetGuid();

        await Json(await other.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId, classId = otherClassId, type = "SINGLE", content = "Private", difficulty = 1,
            options = new[] { new { label = "A", content = "A", isCorrect = true, position = 1 },
                              new { label = "B", content = "B", isCorrect = false, position = 2 } },
            topics = new[] { new { topicId, weight = 1m } }
        }));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await teacher.PostAsync(publish, null)).StatusCode);
        var valid = await Create(1);
        (await teacher.PostAsync($"/api/v1/quizzes/{valid}/publish", null)).EnsureSuccessStatusCode();
        var state = await Json(await student.PostAsync($"/api/v1/quizzes/{valid}/attempts", null));
        Assert.Equal("2 + 2 = ?", state.GetProperty("questions")[0].GetProperty("contentSnapshot").GetString());

        // Only the original question can satisfy the second cell. The first must use the new one.
        var topic = await Json(await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId, name = $"Extra-{tag}", slug = $"extra-{tag}"
        }));
        var second = topic.GetProperty("id").GetGuid();
        var options = new[] { new { label = "A", content = "4", isCorrect = true, position = 1 },
                              new { label = "B", content = "5", isCorrect = false, position = 2 } };
        await Json(await teacher.PatchAsJsonAsync($"/api/v1/questions/{questionId}", new
        {
            type = "SINGLE", content = "Shared across topics", difficulty = 1, options, rowVersion = 1,
            topics = new[] { new { topicId, weight = 0.5m }, new { topicId = second, weight = 0.5m } }
        }));
        await Json(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId, classId, type = "SINGLE", content = "First only", difficulty = 1,
            options, topics = new[] { new { topicId, weight = 1m } }
        }));
        var feasible = await Json(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Overlap", selectionMode = "MATRIX", maxScore = 10, durationMinutes = 10, shuffleQuestions = false,
            matrix = new[] { topicId, second }.Select(id => new { topicId = id, difficulty = 1, count = 1, pointsPerQuestion = 5 })
        }));
        var quizUrl = $"/api/v1/quizzes/{feasible.GetProperty("id")}";
        (await teacher.PostAsync(quizUrl + "/publish", null)).EnsureSuccessStatusCode();
        var drawn = (await Json(await student.PostAsync(quizUrl + "/attempts", null))).GetProperty("questions");
        Assert.Equal("First only", drawn[0].GetProperty("contentSnapshot").GetString());
        Assert.Equal("Shared across topics", drawn[1].GetProperty("contentSnapshot").GetString());
    }

    [Fact]
    public async Task ExamWaitsUntilOpen_AndBlankGradeCannotPublish()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, teacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"wait_t{tag}@gmail.com", "TEACHER");
        var (student, studentId, _, _) = await factory.CreateAuthenticatedClientAsync($"wait_s{tag}@gmail.com");
        var (classId, _, _, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
        var exam = new Assignment { ClassId = classId, CreatedBy = teacherId, AssignmentType = "EXAM",
            Title = "Wait", Instructions = "SECRET", Status = "PUBLISHED", OpenAt = DateTimeOffset.UtcNow.AddHours(1) };
        db.Add(exam);
        await db.SaveChangesAsync();
        var question = new AssignmentQuestion { AssignmentId = exam.Id, Position = 1, Content = "SECRET", QuestionType = "ESSAY" };
        db.Add(question);
        await db.SaveChangesAsync();
        var url = $"/api/v1/assignments/{exam.Id}";
        foreach (var route in new[] { url, url + "/my-work" })
        {
            var data = await Json(await student.GetAsync(route));
            Assert.Equal("NOT_OPENED", data.GetProperty("assignment").GetProperty("status").GetString());
            Assert.False(data.TryGetProperty("questions", out _));
            Assert.DoesNotContain("SECRET", data.ToString());
        }
        exam.OpenAt = DateTimeOffset.UtcNow.AddHours(-1);
        var sub = new Submission { AssignmentId = exam.Id, StudentId = studentId, NeedsManualGrading = true,
            SubmittedAt = DateTimeOffset.UtcNow, GradesPublished = false };
        db.Add(sub);
        await db.SaveChangesAsync();
        var answer = new SubmissionAnswer { SubmissionId = sub.Id, AssignmentQuestionId = question.Id,
            QuestionTypeSnapshot = "ESSAY", MaxPointsSnapshot = 1, ContentSnapshot = question.Content, GradingStatus = "NEEDS_MANUAL" };
        db.Add(answer);
        await db.SaveChangesAsync();
        Task<HttpResponseMessage> Grade(decimal? points, bool publish) =>
            teacher.PutAsJsonAsync($"/api/v1/submissions/{sub.Id}/grade-answers", new
            {
                answers = new[] { new { submissionAnswerId = answer.Id, awardedPoints = points } },
                publishGrades = publish
            });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Grade(null, true)).StatusCode);
        (await Grade(null, false)).EnsureSuccessStatusCode();
        Assert.Null((await db.SubmissionAnswers.AsNoTracking().SingleAsync(a => a.Id == answer.Id)).AwardedPoints);
        (await Grade(0, true)).EnsureSuccessStatusCode();
        Assert.Equal(0m, (await db.SubmissionAnswers.AsNoTracking().SingleAsync(a => a.Id == answer.Id)).AwardedPoints);
    }

    [Fact]
    public async Task SubmissionDownload_RequiresTeacherAndCleanScan()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, teacherId, _, _) = await factory.CreateAuthenticatedClientAsync($"file_t{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"file_s{tag}@gmail.com");
        var (outsider, _, _, _) = await factory.CreateAuthenticatedClientAsync($"file_o{tag}@gmail.com");
        var (classId, _, _, _) = await SetupClassAndQuestionsAsync(teacher, student, tag);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClassroomDbContext>();
        var work = new Assignment { ClassId = classId, CreatedBy = teacherId, Title = "Upload", Status = "PUBLISHED" };
        db.Add(work);
        await db.SaveChangesAsync();
        var bytes = "%PDF-1.4 test"u8.ToArray();
        var signed = await Json(await student.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId, purpose = "SUBMISSION", fileName = "answer.pdf", contentType = "application/pdf", fileSizeBytes = bytes.Length
        }));
        using var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new("application/pdf");
        (await student.PutAsync(signed.GetProperty("uploadUrl").GetString(), content)).EnsureSuccessStatusCode();
        var submit = $"/api/v1/assignments/{work.Id}/submissions";
        Assert.Equal(HttpStatusCode.BadRequest, (await student.PostAsJsonAsync(submit, new { textContent = " " })).StatusCode);
        var sub = await Json(await student.PostAsJsonAsync(submit, new { attachmentKey = signed.GetProperty("objectKey") }));
        var id = sub.GetProperty("id").GetGuid();
        var url = $"/api/v1/submissions/{id}/download";
        var rows = db.Submissions.Where(s => s.Id == id);
        await rows.ExecuteUpdateAsync(u => u.SetProperty(s => s.ScanStatus, "REJECTED"));
        Assert.Equal(HttpStatusCode.Forbidden, (await teacher.GetAsync(url)).StatusCode);
        await rows.ExecuteUpdateAsync(u => u.SetProperty(s => s.ScanStatus, "CLEAN"));
        Assert.Equal(HttpStatusCode.Forbidden, (await outsider.GetAsync(url)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await student.GetAsync(url)).StatusCode);
        var download = await Json(await teacher.GetAsync(url));
        Assert.Equal("answer.pdf", download.GetProperty("fileName").GetString());
        Assert.Equal(bytes, await teacher.GetByteArrayAsync(download.GetProperty("url").GetString()));
        var question = new AssignmentQuestion { AssignmentId = work.Id, Position = 1, QuestionType = "FILE", Content = "PDF" };
        db.Add(question);
        await db.SaveChangesAsync();
        var answer = new SubmissionAnswer { SubmissionId = id, AssignmentQuestionId = question.Id,
            QuestionTypeSnapshot = "FILE", ContentSnapshot = "PDF", AttachmentKey = signed.GetProperty("objectKey").GetString() };
        db.Add(answer);
        await db.SaveChangesAsync();
        var byAnswer = await Json(await teacher.GetAsync($"{url}?answerId={answer.Id}"));
        Assert.Equal(bytes.Length, byAnswer.GetProperty("fileSizeBytes").GetInt64());
        Assert.Equal(HttpStatusCode.NotFound, (await teacher.GetAsync($"{url}?answerId={Guid.NewGuid()}")).StatusCode);
        var overview = await Json(await teacher.GetAsync($"/api/v1/assignments/{work.Id}/overview"));
        Assert.DoesNotContain("attachmentKey", overview.GetRawText());
        Assert.Contains("answer.pdf", overview.GetRawText());
    }

    private static async Task<(Guid ClassId, Guid TopicId, Guid QuestionId, Guid CorrectOptionId)> SetupClassAndQuestionsAsync(
        HttpClient teacher,
        HttpClient student,
        string tag)
    {
        var clsRes = await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Exam Class {tag}"
        });
        clsRes.EnsureSuccessStatusCode();
        var clsJson = await clsRes.Content.ReadFromJsonAsync<JsonElement>();
        var classId = clsJson.GetProperty("id").GetGuid();
        var joinCode = clsJson.GetProperty("joinCode").GetString()!;

        var joinRes = await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode });
        joinRes.EnsureSuccessStatusCode();

        var tRes = await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"ExamTopic-{tag}",
            slug = $"exam-topic-{tag}",
            sortOrder = 1
        });
        tRes.EnsureSuccessStatusCode();
        var topicId = (await tRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var qRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "SINGLE",
            content = "2 + 2 = ?",
            explanation = "Basic arithmetic",
            difficulty = 1,
            options = new[]
            {
                new { label = "A", content = "4", isCorrect = true, position = 1 },
                new { label = "B", content = "5", isCorrect = false, position = 2 }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        qRes.EnsureSuccessStatusCode();
        var questionId = (await qRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        // Get option ID via preview later or DB? Wait: let's preview quiz after creating it to get exact option ID!
        return (classId, topicId, questionId, Guid.Empty);
    }

    private static async Task<Guid> CreateAndPublishManualQuizAsync(HttpClient teacher, Guid classId, Guid questionId, decimal maxScore)
    {
        var quizRes = await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Quiz 1",
            selectionMode = "MANUAL",
            questions = new[] { new { questionId, position = 1, maxPoints = maxScore } },
            maxScore,
            durationMinutes = 30,
            maxAttempts = 2
        });
        quizRes.EnsureSuccessStatusCode();
        var quizId = (await quizRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var pubRes = await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null);
        pubRes.EnsureSuccessStatusCode();
        return quizId;
    }
}
