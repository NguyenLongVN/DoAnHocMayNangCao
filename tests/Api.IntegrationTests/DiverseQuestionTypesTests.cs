using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Modules.Classroom.Infrastructure.Configurations;

namespace Api.IntegrationTests;

[Collection("IntegrationTests")]
public sealed class DiverseQuestionTypesTests(TestWebAppFactory factory)
{
    private static async Task<JsonElement> ReadJsonAsync(HttpResponseMessage res)
    {
        var raw = await res.Content.ReadAsStringAsync();
        Assert.True(res.IsSuccessStatusCode, $"Expected 2xx, got {(int)res.StatusCode}: {raw}");
        return JsonDocument.Parse(raw).RootElement;
    }

    private static void AssertNoStructuredSecrets(string rawJson)
    {
        Assert.DoesNotContain("\"correctPairs\"", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"correctOrder\"", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"isCorrect\"", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Hà Nội", rawJson, StringComparison.Ordinal);

        using var doc = JsonDocument.Parse(rawJson);
        if (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("questions", out var qs))
        {
            foreach (var q in qs.EnumerateArray())
            {
                if (q.TryGetProperty("acceptedAnswers", out var aa))
                    Assert.Equal(JsonValueKind.Null, aa.ValueKind);
                if (q.TryGetProperty("gradingRubric", out var gr))
                    Assert.Equal(JsonValueKind.Null, gr.ValueKind);
            }
        }
    }

    [Fact]
    public async Task QuestionBank_SupportsAllDiverseTypes_AndValidatesConfigs()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"dqt_qb_t_{tag}@gmail.com", "TEACHER");

        // Ensure teacher is active in MATH subject
        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Diverse QB Class {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();

        var topicRes = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"DiverseTopic-{tag}",
            slug = $"diverse-topic-{tag}",
            sortOrder = 1
        }));
        var topicId = topicRes.GetProperty("id").GetGuid();

        // 1. Reject invalid ORDERING (< 3 items)
        var invalidOrderRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "MULTI",
            interactionType = "ORDERING",
            content = "Sắp xếp 2 bước?",
            difficulty = 1,
            interactionConfig = new
            {
                items = new[] { new { id = "i1", text = "A" }, new { id = "i2", text = "B" } },
                correctOrder = new[] { "i1", "i2" }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalidOrderRes.StatusCode);

        // 2. Reject invalid FILL_BLANK missing accepted answers
        var invalidBlankRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "MULTI",
            interactionType = "FILL_BLANK",
            content = "Từ khóa {{1}}",
            difficulty = 1,
            interactionConfig = new
            {
                blanks = new[] { new { id = "b1", index = 1, acceptedAnswers = Array.Empty<string>(), caseSensitive = false } }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalidBlankRes.StatusCode);

        // 3. Reject invalid MATCHING (< 2 pairs)
        var invalidMatchRes = await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "MULTI",
            interactionType = "MATCHING",
            content = "Nối 1 cặp",
            difficulty = 1,
            interactionConfig = new
            {
                leftItems = new[] { new { id = "l1", text = "L1" } },
                rightItems = new[] { new { id = "r1", text = "R1" } },
                correctPairs = new[] { new { leftId = "l1", rightId = "r1" } },
                shuffleRight = true
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalidMatchRes.StatusCode);

        // 4. Create valid TRUE_FALSE_GROUP, MATCHING, FILL_BLANK, ORDERING, ESSAY, FILE_UPLOAD
        var tfGroup = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "MULTI",
            interactionType = "TRUE_FALSE_GROUP",
            content = "Xét các mệnh đề SQL:",
            difficulty = 2,
            interactionConfig = new
            {
                statements = new[]
                {
                    new { id = "s1", text = "Ý a", isCorrect = true },
                    new { id = "s2", text = "Ý b", isCorrect = false },
                    new { id = "s3", text = "Ý c", isCorrect = true },
                    new { id = "s4", text = "Ý d", isCorrect = false },
                }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }));
        var tfDetail = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/questions/{tfGroup.GetProperty("id").GetGuid()}"));
        Assert.Equal("MULTI", tfDetail.GetProperty("type").GetString());
        Assert.Equal("TRUE_FALSE_GROUP", tfDetail.GetProperty("interactionType").GetString());
        Assert.Equal(4, tfDetail.GetProperty("interactionConfig").GetProperty("statements").GetArrayLength());

        var essay = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "SHORT",
            interactionType = "ESSAY",
            content = "Phân tích ưu nhược điểm của chỉ mục B-Tree",
            difficulty = 3,
            interactionConfig = new { minWords = 20, maxWords = 300, gradingRubric = "Nêu được tốc độ tìm kiếm & chi phí cập nhật" },
            topics = new[] { new { topicId, weight = 1.00m } }
        }));
        var essayDetail = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/questions/{essay.GetProperty("id").GetGuid()}"));
        Assert.Equal("SHORT", essayDetail.GetProperty("type").GetString());
        Assert.Equal("ESSAY", essayDetail.GetProperty("interactionType").GetString());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Quiz_StructuredTypes_StripSecretsFromSnapshot_AndAutoGradePartialCredit(bool asAdmin)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"dqt_qz_t_{tag}@gmail.com", "TEACHER");
        var (admin, adminId, _, _) = await factory.CreateAuthenticatedClientAsync($"grader_{tag}@gmail.com", "ADMIN");
        var grader = asAdmin ? admin : teacher;
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"dqt_qz_s_{tag}@gmail.com");

        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Diverse Quiz Class {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;
        await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode }));

        var topic = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/topics", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            parentId = (Guid?)null,
            name = $"QuizTopic-{tag}",
            slug = $"quiz-topic-{tag}",
            sortOrder = 1
        }));
        var topicId = topic.GetProperty("id").GetGuid();

        var qTfId = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "MULTI",
            interactionType = "TRUE_FALSE_GROUP",
            content = "Đánh giá 4 phát biểu",
            difficulty = 1,
            interactionConfig = new
            {
                statements = new[]
                {
                    new { id = "s1", text = "Mệnh đề 1", isCorrect = true },
                    new { id = "s2", text = "Mệnh đề 2", isCorrect = false },
                    new { id = "s3", text = "Mệnh đề 3", isCorrect = true },
                    new { id = "s4", text = "Mệnh đề 4", isCorrect = false },
                }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }))).GetProperty("id").GetGuid();

        var qMatchId = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "MULTI",
            interactionType = "MATCHING",
            content = "Ghép từ khóa SQL",
            difficulty = 2,
            interactionConfig = new
            {
                leftItems = new[] { new { id = "l1", text = "SELECT" }, new { id = "l2", text = "WHERE" } },
                rightItems = new[]
                {
                    new { id = "r1", text = "Chọn cột" },
                    new { id = "r2", text = "Lọc dòng" },
                    new { id = "r3", text = "Nhiễu" }
                },
                correctPairs = new[] { new { leftId = "l1", rightId = "r1" }, new { leftId = "l2", rightId = "r2" } },
                shuffleRight = true
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }))).GetProperty("id").GetGuid();

        var qBlankId = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "MULTI",
            interactionType = "FILL_BLANK",
            content = "Dùng {{1}} để sắp xếp và {{2}} để lọc nhóm.",
            difficulty = 2,
            interactionConfig = new
            {
                blanks = new[]
                {
                    new { id = "b1", index = 1, acceptedAnswers = new[] { "ORDER BY", "orderby" }, caseSensitive = false },
                    new { id = "b2", index = 2, acceptedAnswers = new[] { "HAVING" }, caseSensitive = true }
                }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }))).GetProperty("id").GetGuid();

        var qOrderId = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "MULTI",
            interactionType = "ORDERING",
            content = "Sắp xếp 3 bước",
            difficulty = 1,
            interactionConfig = new
            {
                items = new[]
                {
                    new { id = "i1", text = "Bước 1" },
                    new { id = "i2", text = "Bước 2" },
                    new { id = "i3", text = "Bước 3" }
                },
                correctOrder = new[] { "i1", "i2", "i3" }
            },
            topics = new[] { new { topicId, weight = 1.00m } }
        }))).GetProperty("id").GetGuid();

        var qEssayId = (await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/questions", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            classId,
            type = "SHORT",
            interactionType = "ESSAY",
            content = "Trình bày vai trò của khóa ngoại",
            difficulty = 2,
            interactionConfig = new { minWords = 5, maxWords = 200, gradingRubric = "Toàn vẹn tham chiếu" },
            topics = new[] { new { topicId, weight = 1.00m } }
        }))).GetProperty("id").GetGuid();

        var quiz = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/quizzes", new
        {
            title = "Quiz Đa Dạng",
            selectionMode = "MANUAL",
            showResultPolicy = "IMMEDIATE",
            showCorrectAnswers = true,
            maxScore = 20m,
            durationMinutes = 30,
            maxAttempts = 1,
            questions = new[]
            {
                new { questionId = qTfId, position = 1, maxPoints = 4m },
                new { questionId = qMatchId, position = 2, maxPoints = 4m },
                new { questionId = qBlankId, position = 3, maxPoints = 4m },
                new { questionId = qOrderId, position = 4, maxPoints = 3m },
                new { questionId = qEssayId, position = 5, maxPoints = 5m },
            }
        }));
        var quizId = quiz.GetProperty("id").GetGuid();
        await ReadJsonAsync(await teacher.PostAsync($"/api/v1/quizzes/{quizId}/publish", null));

        // Student starts attempt -> verify zero secret leaks
        var startRes = await student.PostAsync($"/api/v1/quizzes/{quizId}/attempts", null);
        startRes.EnsureSuccessStatusCode();
        var startRaw = await startRes.Content.ReadAsStringAsync();
        AssertNoStructuredSecrets(startRaw);
        var startJson = JsonDocument.Parse(startRaw).RootElement;
        var attemptId = startJson.GetProperty("attemptId").GetGuid();
        var sessionToken = startJson.GetProperty("sessionToken").GetString()!;

        var stateRes = await student.GetAsync($"/api/v1/attempts/{attemptId}/state");
        stateRes.EnsureSuccessStatusCode();
        AssertNoStructuredSecrets(await stateRes.Content.ReadAsStringAsync());

        var snaps = startJson.GetProperty("questions").EnumerateArray().ToList();
        var snapTf = snaps.Single(s => s.GetProperty("interactionType").GetString() == "TRUE_FALSE_GROUP");
        var snapMatch = snaps.Single(s => s.GetProperty("interactionType").GetString() == "MATCHING");
        var snapBlank = snaps.Single(s => s.GetProperty("interactionType").GetString() == "FILL_BLANK");
        var snapOrder = snaps.Single(s => s.GetProperty("interactionType").GetString() == "ORDERING");
        var snapEssay = snaps.Single(s => s.GetProperty("interactionType").GetString() == "ESSAY");

        // Verify ORDERING items are shuffled away from original ["i1","i2","i3"]
        var shownOrderIds = snapOrder.GetProperty("interactionConfig").GetProperty("items")
            .EnumerateArray().Select(x => x.GetProperty("id").GetString()!).ToArray();
        Assert.NotEqual(new[] { "i1", "i2", "i3" }, shownOrderIds);

        // Student submits partial structured answers:
        // TF: 3/4 correct => 3.00 pts
        // MATCHING: 1/2 correct => 2.00 pts
        // FILL_BLANK: b1 case-insensitive trimmed + b2 exact => 4.00 pts
        // ORDERING: 1/3 exact positions ([i1, i3, i2]) => 1.00 pt
        // ESSAY: text => NEEDS_MANUAL
        var saveReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/attempts/{attemptId}/answers");
        saveReq.Headers.Add("X-Exam-Session", sessionToken);
        saveReq.Content = JsonContent.Create(new
        {
            answers = new object[]
            {
                new
                {
                    snapshotId = snapTf.GetProperty("id").GetGuid(),
                    selectedOptionIds = Array.Empty<Guid>(),
                    textAnswer = (string?)null,
                    clientSeq = 1,
                    structuredAnswer = new { choices = new Dictionary<string, bool> { ["s1"] = true, ["s2"] = false, ["s3"] = true, ["s4"] = true } }
                },
                new
                {
                    snapshotId = snapMatch.GetProperty("id").GetGuid(),
                    selectedOptionIds = Array.Empty<Guid>(),
                    textAnswer = (string?)null,
                    clientSeq = 1,
                    structuredAnswer = new { pairs = new Dictionary<string, string> { ["l1"] = "r1", ["l2"] = "r3" } }
                },
                new
                {
                    snapshotId = snapBlank.GetProperty("id").GetGuid(),
                    selectedOptionIds = Array.Empty<Guid>(),
                    textAnswer = (string?)null,
                    clientSeq = 1,
                    structuredAnswer = new { blanks = new Dictionary<string, string> { ["b1"] = "  order BY ", ["b2"] = "HAVING" } }
                },
                new
                {
                    snapshotId = snapOrder.GetProperty("id").GetGuid(),
                    selectedOptionIds = Array.Empty<Guid>(),
                    textAnswer = (string?)null,
                    clientSeq = 1,
                    structuredAnswer = new { orderedIds = new[] { "i1", "i3", "i2" } }
                },
                new
                {
                    snapshotId = snapEssay.GetProperty("id").GetGuid(),
                    selectedOptionIds = Array.Empty<Guid>(),
                    textAnswer = "Khóa ngoại đảm bảo toàn vẹn dữ liệu giữa hai bảng.",
                    clientSeq = 1
                }
            }
        });
        (await student.SendAsync(saveReq)).EnsureSuccessStatusCode();

        var submitJson = await ReadJsonAsync(await student.PostAsync($"/api/v1/attempts/{attemptId}/submit", null));
        Assert.True(submitJson.GetProperty("needsManualGrading").GetBoolean());
        Assert.Equal(10m, submitJson.GetProperty("finalScore").GetDecimal());

        // Manual grading queue contains only ESSAY
        var queue = await ReadJsonAsync(await grader.GetAsync($"/api/v1/quizzes/{quizId}/manual-grading"));
        Assert.Equal(1, queue.GetArrayLength());
        var essayRow = queue[0];
        Assert.Equal("ESSAY", essayRow.GetProperty("interaction_type").GetString());
        var essayAnswerId = essayRow.GetProperty("answer_id").GetGuid();

        // Teacher grades essay 4.00 => finalScore becomes 14.00
        var gradeJson = await ReadJsonAsync(await grader.PatchAsJsonAsync(
            $"/api/v1/attempts/{attemptId}/answers/{essayAnswerId}/grade",
            new { awardedPoints = 4m, feedback = "Tốt" }));
        Assert.Equal(14m, gradeJson.GetProperty("finalScore").GetDecimal());
        if (asAdmin) await ClassAuditAssert.Recorded(admin, adminId, classId, attemptId, "ATTEMPT_GRADED");

        var result = await ReadJsonAsync(await student.GetAsync($"/api/v1/attempts/{attemptId}/result"));
        Assert.Equal(14m, result.GetProperty("finalScore").GetDecimal());
        var tfResult = result.GetProperty("items").EnumerateArray().Single(x => x.GetProperty("interactionType").GetString() == "TRUE_FALSE_GROUP");
        Assert.Equal(3m, tfResult.GetProperty("awardedPoints").GetDecimal());
        Assert.Equal(JsonValueKind.Object, tfResult.GetProperty("correctInteractionAnswer").ValueKind);
    }

    [Fact]
    public async Task Assignment_StructuredTypes_StripSecretsAndGradePartialCredit()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (teacher, _, _, _) = await factory.CreateAuthenticatedClientAsync($"dqt_asg_t_{tag}@gmail.com", "TEACHER");
        var (student, _, _, _) = await factory.CreateAuthenticatedClientAsync($"dqt_asg_s_{tag}@gmail.com");

        var cls = await ReadJsonAsync(await teacher.PostAsJsonAsync("/api/v1/classes", new
        {
            subjectId = SubjectConfiguration.MathSubjectId,
            name = $"Diverse Asg Class {tag}"
        }));
        var classId = cls.GetProperty("id").GetGuid();
        var joinCode = cls.GetProperty("joinCode").GetString()!;
        await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/classes/join", new { joinCode }));

        var createAsg = await ReadJsonAsync(await teacher.PostAsJsonAsync($"/api/v1/classes/{classId}/assignments", new
        {
            title = "Đề kiểm tra đa dạng",
            assignmentType = "EXAM",
            status = "DRAFT",
            maxScore = 15m,
            showCorrectAnswers = true,
            publishGradesPolicy = "AFTER_GRADING"
        }));
        var assignmentId = createAsg.GetProperty("id").GetGuid();

        await ReadJsonAsync(await teacher.PutAsJsonAsync($"/api/v1/assignments/{assignmentId}/questions", new
        {
            questions = new object[]
            {
                new
                {
                    position = 1,
                    questionType = "MULTI",
                    interactionType = "TRUE_FALSE_GROUP",
                    content = "Đúng/Sai 4 ý",
                    maxPoints = 4m,
                    interactionConfig = new
                    {
                        statements = new[]
                        {
                            new { id = "a", text = "A", isCorrect = true },
                            new { id = "b", text = "B", isCorrect = true },
                            new { id = "c", text = "C", isCorrect = false },
                            new { id = "d", text = "D", isCorrect = false },
                        }
                    }
                },
                new
                {
                    position = 2,
                    questionType = "MULTI",
                    interactionType = "MATCHING",
                    content = "Nối cặp",
                    maxPoints = 4m,
                    interactionConfig = new
                    {
                        leftItems = new[] { new { id = "l1", text = "1" }, new { id = "l2", text = "2" } },
                        rightItems = new[] { new { id = "r1", text = "I" }, new { id = "r2", text = "II" } },
                        correctPairs = new[] { new { leftId = "l1", rightId = "r1" }, new { leftId = "l2", rightId = "r2" } },
                        shuffleRight = true
                    }
                },
                new
                {
                    position = 3,
                    questionType = "MULTI",
                    interactionType = "FILL_BLANK",
                    content = "Thủ đô là {{1}}",
                    maxPoints = 2m,
                    interactionConfig = new
                    {
                        blanks = new[]
                        {
                            new { id = "b1", index = 1, acceptedAnswers = new[] { "Hà Nội" }, caseSensitive = false }
                        }
                    }
                },
                new
                {
                    position = 4,
                    questionType = "MULTI",
                    interactionType = "ORDERING",
                    content = "Sắp xếp",
                    maxPoints = 3m,
                    interactionConfig = new
                    {
                        items = new[] { new { id = "o1", text = "1" }, new { id = "o2", text = "2" }, new { id = "o3", text = "3" } },
                        correctOrder = new[] { "o1", "o2", "o3" }
                    }
                },
                new
                {
                    position = 5,
                    questionType = "FILE",
                    interactionType = "FILE_UPLOAD",
                    content = "Nộp bài PDF",
                    maxPoints = 2m,
                    interactionConfig = new { allowedExtensions = new[] { ".pdf" }, maxFileSizeMb = 5 }
                }
            }
        }));

        var asgDetail = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/assignments/{assignmentId}"));
        var currentRowVersion = asgDetail.GetProperty("assignment").GetProperty("rowVersion").GetInt32();

        await ReadJsonAsync(await teacher.PatchAsJsonAsync($"/api/v1/assignments/{assignmentId}", new
        {
            title = "Đề kiểm tra đa dạng",
            maxScore = 15m,
            status = "PUBLISHED",
            showCorrectAnswers = true,
            publishGradesPolicy = "AFTER_GRADING",
            rowVersion = currentRowVersion
        }));

        // Student fetches my-work -> ZERO secret leakage while not submitted
        var workRes = await student.GetAsync($"/api/v1/assignments/{assignmentId}/my-work");
        workRes.EnsureSuccessStatusCode();
        var workRaw = await workRes.Content.ReadAsStringAsync();
        AssertNoStructuredSecrets(workRaw);
        var work = JsonDocument.Parse(workRaw).RootElement;
        var questions = work.GetProperty("questions").EnumerateArray().ToList();
        var q1Id = questions[0].GetProperty("id").GetGuid();
        var q2Id = questions[1].GetProperty("id").GetGuid();
        var q3Id = questions[2].GetProperty("id").GetGuid();
        var q4Id = questions[3].GetProperty("id").GetGuid();
        var q5Id = questions[4].GetProperty("id").GetGuid();

        // Upload dummy PDF for FILE_UPLOAD question
        var pdfBytes = "%PDF-1.4 demo"u8.ToArray();
        var signed = await ReadJsonAsync(await student.PostAsJsonAsync("/api/v1/uploads/presign", new
        {
            classId, purpose = "SUBMISSION", fileName = "bai-lam.pdf", contentType = "application/pdf", fileSizeBytes = pdfBytes.Length
        }));
        using var fileContent = new ByteArrayContent(pdfBytes);
        fileContent.Headers.ContentType = new("application/pdf");
        (await student.PutAsync(signed.GetProperty("uploadUrl").GetString(), fileContent)).EnsureSuccessStatusCode();
        var objectKey = signed.GetProperty("objectKey").GetString()!;

        var submitJson = await ReadJsonAsync(await student.PostAsJsonAsync($"/api/v1/assignments/{assignmentId}/submit-answers", new
        {
            rowVersion = (int?)null,
            answers = new object[]
            {
                new { assignmentQuestionId = q1Id, selectedOptionIds = Array.Empty<string>(), clientSeq = 1, structuredAnswer = new { choices = new Dictionary<string, bool> { ["a"] = true, ["b"] = true, ["c"] = false, ["d"] = true } } }, // 3/4 = 3đ
                new { assignmentQuestionId = q2Id, selectedOptionIds = Array.Empty<string>(), clientSeq = 1, structuredAnswer = new { pairs = new Dictionary<string, string> { ["l1"] = "r1", ["l2"] = "r1" } } }, // 1/2 = 2đ
                new { assignmentQuestionId = q3Id, selectedOptionIds = Array.Empty<string>(), clientSeq = 1, structuredAnswer = new { blanks = new Dictionary<string, string> { ["b1"] = "hà nội" } } }, // 1/1 = 2đ
                new { assignmentQuestionId = q4Id, selectedOptionIds = Array.Empty<string>(), clientSeq = 1, structuredAnswer = new { orderedIds = new[] { "o1", "o3", "o2" } } }, // 1/3 = 1đ
                new { assignmentQuestionId = q5Id, selectedOptionIds = Array.Empty<string>(), clientSeq = 1, attachmentKey = objectKey, structuredAnswer = new { fileKey = objectKey, fileName = "bai-lam.pdf" } } // NEEDS_MANUAL
            }
        }));
        Assert.True(submitJson.GetProperty("hasSubmitted").GetBoolean());
        Assert.Equal("SUBMITTED", submitJson.GetProperty("status").GetString());

        var overview = await ReadJsonAsync(await teacher.GetAsync($"/api/v1/assignments/{assignmentId}/overview"));
        var sub = overview.GetProperty("students")[0].GetProperty("latestSubmission");
        Assert.True(sub.GetProperty("needsManualGrading").GetBoolean());
        var subAnswers = sub.GetProperty("answers").EnumerateArray().ToDictionary(a => a.GetProperty("assignmentQuestionId").GetGuid());
        Assert.Equal("AUTO_GRADED", subAnswers[q1Id].GetProperty("gradingStatus").GetString());
        Assert.Equal(3m, subAnswers[q1Id].GetProperty("awardedPoints").GetDecimal());
        Assert.Equal(2m, subAnswers[q2Id].GetProperty("awardedPoints").GetDecimal());
        Assert.Equal(2m, subAnswers[q3Id].GetProperty("awardedPoints").GetDecimal());
        Assert.Equal(1m, subAnswers[q4Id].GetProperty("awardedPoints").GetDecimal());
        Assert.Equal("NEEDS_MANUAL", subAnswers[q5Id].GetProperty("gradingStatus").GetString());
    }
}
