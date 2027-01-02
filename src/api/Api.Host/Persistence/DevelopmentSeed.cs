using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Modules.Auth.Domain;
using Modules.Classroom.Domain;
using Modules.Exam.Domain;
using Modules.LearningPath.Domain;
using Modules.QuestionBank.Domain;

namespace Api.Host.Persistence;

internal static class DevelopmentSeed
{
    public static async Task RunAsync(AppDbContext db)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(hashtext('smartclass-dev-seed'))");

        await TinHoc11DemoSeeder.SeedAsync(db);

        var mathSamples = new (string Name, string Prompt, string Correct, string Wrong)[]
        {
            ("Số và đại số", "Giá trị tuyệt đối của −5 là bao nhiêu?", "5", "−5"),
            ("Phân số", "1/2 + 1/4 bằng bao nhiêu?", "3/4", "2/6"),
            ("Biểu thức đại số", "Với x = 3, tính 2x + 1.", "7", "6"),
            ("Phương trình bậc nhất", "Giải phương trình 2x + 1 = 9.", "x = 4", "x = 5"),
            ("Hàm số bậc nhất", "Hệ số góc của đường thẳng y = 3x + 2 là bao nhiêu?", "3", "2")
        };

        await SeedSubjectTopics(db, "MATH", mathSamples);
        await db.SaveChangesAsync();

        await SeedMath11DemoClassAsync(db, mathSamples);
        await SeedScheduleDemoEventsAsync(db);
        await SeedClassroomStudentsAsync(db);
        await transaction.CommitAsync();
    }

    private static Guid SeedGuid(string key)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes("smartclass-math11-demo:" + key));
        return new Guid(hash[..16]);
    }

    private static async Task SeedScheduleDemoEventsAsync(AppDbContext db)
    {
        var vnOffset = TimeSpan.FromHours(7);
        var mathSubjectId = await db.Subjects.AsNoTracking()
            .Where(s => s.Code == "MATH")
            .Select(s => s.Id)
            .FirstOrDefaultAsync();
        var csSubjectId = await db.Subjects.AsNoTracking()
            .Where(s => s.Code == "CS")
            .Select(s => s.Id)
            .FirstOrDefaultAsync();

        var mathClass = mathSubjectId == Guid.Empty
            ? null
            : await db.Classes.AsNoTracking()
                .Where(c => c.Status == "ACTIVE" && c.SubjectId == mathSubjectId)
                .OrderBy(c => c.CreatedAt)
                .FirstOrDefaultAsync();
        var csClass = csSubjectId == Guid.Empty
            ? null
            : await db.Classes.AsNoTracking()
                .Where(c => c.Status == "ACTIVE" && c.SubjectId == csSubjectId)
                .OrderBy(c => c.CreatedAt)
                .FirstOrDefaultAsync();

        if (mathClass is null && csClass is null)
            return;

        // 4 consecutive weeks starting Monday 28/12/2026 (Vietnam time +07:00)
        var baseMondayVn = new DateTime(2026, 12, 28, 0, 0, 0, DateTimeKind.Unspecified);
        var slots = new (string SlotKey, bool IsCs, int DayOffset, int Hour, int Minute, string Title, string Description)[]
        {
            ("mon-am", false, 0, 8, 0, "Luyện tập Hàm số lượng giác", "Thực hành xác định tập xác định, tính tuần hoàn và giải phương trình lượng giác cơ bản."),
            ("mon-pm", true, 0, 14, 0, "Thực hành truy vấn SQL cơ bản", "Viết câu lệnh SELECT, WHERE, ORDER BY và JOIN trên mô hình cơ sở dữ liệu mẫu."),
            ("tue-am", true, 1, 8, 30, "Cơ sở dữ liệu quan hệ & Khóa", "Ôn tập khái niệm bảng, khóa chính, khóa ngoại và toàn vẹn tham chiếu."),
            ("wed-pm", false, 2, 14, 30, "Luyện tập Hàm số bậc nhất & Đồ thị", "Xác định hệ số góc, vẽ đồ thị và tìm giao điểm hai đường thẳng."),
            ("thu-am", false, 3, 9, 30, "Bài tập Dãy số & Cấp số cộng", "Tìm số hạng tổng quát và tính tổng n số hạng đầu của cấp số cộng."),
            ("fri-pm", true, 4, 15, 30, "Thiết kế lược đồ CSDL Thư viện", "Chuẩn hóa bảng Sách, Độc giả, Phiếu mượn và các ràng buộc quan hệ."),
            ("sat-ev", false, 5, 19, 0, "Tổng ôn cuối tuần chuyên đề Đại số", "Hệ thống hóa kiến thức trọng tâm trong tuần và tự kiểm tra các dạng bài thường gặp.")
        };

        for (var week = 0; week < 4; week++)
        {
            var weekStart = baseMondayVn.AddDays(week * 7);
            foreach (var slot in slots)
            {
                var targetClass = slot.IsCs ? (csClass ?? mathClass!) : (mathClass ?? csClass!);
                var dueVn = new DateTimeOffset(weekStart.AddDays(slot.DayOffset).AddHours(slot.Hour).AddMinutes(slot.Minute), vnOffset);
                var dueUtc = dueVn.ToUniversalTime();
                var assignId = SeedGuid($"schedule-demo:w{week}:{slot.SlotKey}");

                if (await db.Assignments.AnyAsync(a => a.Id == assignId))
                    continue;

                db.Assignments.Add(WithId(new Assignment
                {
                    ClassId = targetClass.Id,
                    CreatedBy = targetClass.OwnerTeacherId,
                    Title = $"[Tuần {week + 1}] {slot.Title}",
                    AssignmentType = "HOMEWORK",
                    Description = slot.Description,
                    Instructions = $"Hoàn thành nội dung '{slot.Title}' đúng thời hạn để củng cố kiến thức tuần {week + 1}.",
                    MaxScore = 10.00m,
                    OpenAt = dueUtc.AddDays(-3),
                    DueAt = dueUtc,
                    CloseAt = dueUtc.AddDays(3),
                    AllowLate = true,
                    ShowCorrectAnswers = true,
                    PublishGradesPolicy = "AFTER_GRADING",
                    Status = "PUBLISHED",
                    IsActive = true,
                    RowVersion = 1,
                    CreatedAt = dueUtc.AddDays(-4),
                    UpdatedAt = dueUtc.AddDays(-4)
                }, assignId));
            }
        }

        await db.SaveChangesAsync();
    }

    private static T WithId<T>(T entity, Guid id) where T : class
    {
        typeof(T).GetProperty("Id")!.SetValue(entity, id);
        return entity;
    }

    private static async Task SeedMath11DemoClassAsync(
        AppDbContext db,
        (string Name, string Prompt, string Correct, string Wrong)[] mathSamples)
    {
        var now = DateTimeOffset.UtcNow;
        var mathSubject = await db.Subjects.SingleAsync(s => s.Code == "MATH");
        var teacher = await db.Users.SingleAsync(u => u.Email == "teacher@gmail.com");
        var student = await db.Users.SingleAsync(u => u.Email == "student@gmail.com");
        var student1 = await db.Users.SingleAsync(u => u.Email == "student1@gmail.com");

        var mathTopics = await db.Topics
            .Where(t => t.SubjectId == mathSubject.Id && t.IsActive)
            .OrderBy(t => t.SortOrder)
            .ToListAsync();
        if (mathTopics.Count < 5)
            return;

        var topicAlgebra = mathTopics[0];      // Số và đại số
        var topicLinearEq = mathTopics[3];     // Phương trình bậc nhất
        var topicLinearFunc = mathTopics[4];   // Hàm số bậc nhất

        const string joinCode = "TOA11A1K";
        var classId = SeedGuid("class:toan11a1");
        var cls = await db.Classes.FirstOrDefaultAsync(c => c.Id == classId || c.JoinCode == joinCode);
        if (cls is null)
        {
            cls = WithId(new ClassroomClass
            {
                SubjectId = mathSubject.Id,
                OwnerTeacherId = teacher.Id,
                JoinCode = joinCode,
                JoinCodeExpiresAt = null,
                Name = "Toán 11A1 - Học kỳ I",
                Description = "Lớp học môn Toán 11: Đại số, Phương trình và Hàm số bậc nhất.",
                Status = "ACTIVE",
                Settings = ClassroomClass.DefaultSettingsJson,
                RowVersion = 1,
                CreatedAt = now.AddDays(-20),
                UpdatedAt = now
            }, SeedGuid("class:toan11a1"));
            db.Classes.Add(cls);
            await db.SaveChangesAsync();
        }
        else if (cls.JoinCodeExpiresAt is not null)
        {
            cls.JoinCodeExpiresAt = null;
            cls.UpdatedAt = now;
            await db.SaveChangesAsync();
        }

        foreach (var (u, role) in new[] { (teacher, "TEACHER"), (student, "STUDENT"), (student1, "STUDENT") })
        {
            if (!await db.ClassMembers.AnyAsync(m => m.ClassId == cls.Id && m.UserId == u.Id))
            {
                db.ClassMembers.Add(WithId(new ClassMember
                {
                    ClassId = cls.Id,
                    UserId = u.Id,
                    Role = role,
                    Status = "ACTIVE",
                    JoinedAt = now.AddDays(-18),
                    CreatedAt = now.AddDays(-18),
                    UpdatedAt = now
                }, SeedGuid($"member:{cls.Id}:{u.Id}")));
            }
        }
        await db.SaveChangesAsync();

        // Seed/migrate the 5 MATH 11 questions strictly into Toán 11A1's class bank (PRIVATE)
        for (var i = 0; i < mathSamples.Length; i++)
        {
            var (_, prompt, correct, wrong) = mathSamples[i];
            var slug = $"demo-math-{i}";
            var topic = await db.Topics.SingleAsync(t => t.SubjectId == mathSubject.Id && t.Slug == slug);
            var existingQ = await db.Questions.SingleOrDefaultAsync(q => q.SubjectId == mathSubject.Id && q.Content == prompt);
            if (existingQ is not null)
            {
                if (existingQ.ClassId != cls.Id || existingQ.Visibility != "PRIVATE" || existingQ.CreatedBy != teacher.Id)
                {
                    existingQ.ClassId = cls.Id;
                    existingQ.CreatedBy = teacher.Id;
                    existingQ.Visibility = "PRIVATE";
                }
                continue;
            }

            var question = new Question
            {
                SubjectId = mathSubject.Id,
                ClassId = cls.Id,
                CreatedBy = teacher.Id,
                Content = prompt,
                Visibility = "PRIVATE"
            };
            db.Questions.Add(question);
            db.QuestionTopics.Add(new QuestionTopic { QuestionId = question.Id, TopicId = topic.Id });
            for (var option = 0; option < 2; option++)
            {
                var right = option == i % 2;
                db.QuestionOptions.Add(new QuestionOption
                {
                    QuestionId = question.Id,
                    Label = option == 0 ? "A" : "B",
                    Content = right ? correct : wrong,
                    IsCorrect = right,
                    Position = option + 1
                });
            }
        }
        await db.SaveChangesAsync();

        // Material
        var matId = SeedGuid("mat:toan11:1");
        if (!await db.Materials.AnyAsync(m => m.Id == matId || (m.ClassId == cls.Id && m.Title == "Chuyên đề Phương trình & Hàm số bậc nhất")))
        {
            db.Materials.Add(WithId(new Material
            {
                ClassId = cls.Id,
                UploadedBy = teacher.Id,
                Title = "Chuyên đề Phương trình & Hàm số bậc nhất",
                Description = "Tài liệu ôn tập cách giải phương trình bậc nhất ax + b = 0 và xác định hệ số góc đường thẳng.",
                MaterialType = "LINK",
                ExternalUrl = "https://vi.wikipedia.org/wiki/H%C3%A0m_s%E1%BB%91_b%E1%BA%ADc_nh%E1%BA%A5t",
                ScanStatus = "CLEAN",
                IsPublished = true,
                IsActive = true
            }, matId));
            db.MaterialTopics.AddRange(
                new MaterialTopic { MaterialId = matId, TopicId = topicLinearEq.Id },
                new MaterialTopic { MaterialId = matId, TopicId = topicLinearFunc.Id }
            );
            await db.SaveChangesAsync();
        }

        // Upcoming Assignment (+4 days)
        var assignId = SeedGuid("assign:toan11:1");
        const string assignTitle = "Bài tập Toán 11: Luyện tập Phương trình & Hàm số bậc nhất";
        if (!await db.Assignments.AnyAsync(a => a.Id == assignId || (a.ClassId == cls.Id && a.Title == assignTitle)))
        {
            db.Assignments.Add(WithId(new Assignment
            {
                ClassId = cls.Id,
                CreatedBy = teacher.Id,
                Title = assignTitle,
                AssignmentType = "HOMEWORK",
                Description = "Bài tập luyện tập phương trình bậc nhất một ẩn và xác định hệ số góc đồ thị hàm số.",
                Instructions = "Hoàn thành 2 câu hỏi dưới đây trước hạn nộp.",
                MaxScore = 10.00m,
                OpenAt = now.AddDays(-1),
                DueAt = now.AddDays(4),
                CloseAt = now.AddDays(6),
                AllowLate = true,
                ShowCorrectAnswers = true,
                PublishGradesPolicy = "AFTER_GRADING",
                Status = "PUBLISHED",
                IsActive = true,
                RowVersion = 1
            }, assignId));
            db.AssignmentTopics.AddRange(
                new AssignmentTopic { AssignmentId = assignId, TopicId = topicLinearEq.Id, Weight = 0.50m },
                new AssignmentTopic { AssignmentId = assignId, TopicId = topicLinearFunc.Id, Weight = 0.50m }
            );
            db.AssignmentQuestions.Add(WithId(new AssignmentQuestion
            {
                AssignmentId = assignId,
                TopicId = topicLinearEq.Id,
                Position = 1,
                QuestionType = "SHORT",
                Content = "Giải phương trình 3x - 6 = 9. Nhập giá trị của x:",
                AcceptedAnswersJson = JsonSerializer.Serialize(new[] { "5", "x = 5", "x=5" }),
                GradingRubricJson = JsonSerializer.Serialize(new { criteria = "Tìm đúng nghiệm x = 5." }),
                Explanation = "3x = 15 suy ra x = 5.",
                MaxPoints = 10.00m,
                Version = 1,
                IsActive = true
            }, SeedGuid("assignq:toan11:1")));
            await db.SaveChangesAsync();
        }

        // Open Quiz (-1d .. +5d)
        var quizId = SeedGuid("quiz:toan11:1");
        const string quizTitle = "Kiểm tra nhanh Toán 11: Hàm số bậc nhất";
        if (!await db.Quizzes.AnyAsync(q => q.Id == quizId || (q.ClassId == cls.Id && q.Title == quizTitle)))
        {
            var mathQuestions = await db.Questions
                .Where(q => q.ClassId == cls.Id && q.SubjectId == mathSubject.Id && q.Status == "ACTIVE")
                .OrderBy(q => q.CreatedAt)
                .Take(2)
                .ToListAsync();

            if (mathQuestions.Count == 2)
            {
                db.Quizzes.Add(WithId(new Quiz
                {
                    ClassId = cls.Id,
                    CreatedBy = teacher.Id,
                    Title = quizTitle,
                    Description = "Kiểm tra nhanh kiến thức Đại số và Hàm số bậc nhất.",
                    SelectionMode = "MANUAL",
                    MaxScore = 10.00m,
                    DurationMinutes = 15,
                    MaxAttempts = 1,
                    OpenAt = now.AddDays(-1),
                    CloseAt = now.AddDays(5),
                    StrictClose = true,
                    ShuffleQuestions = false,
                    ShuffleOptions = true,
                    ShowResultPolicy = "IMMEDIATE",
                    ShowCorrectAnswers = true,
                    MaxViolations = 5,
                    AutoSubmitOnLimit = true,
                    Status = "PUBLISHED",
                    RowVersion = 1
                }, quizId));

                db.QuizQuestions.AddRange(
                    new QuizQuestion { QuizId = quizId, QuestionId = mathQuestions[0].Id, Position = 1, MaxPoints = 5.00m },
                    new QuizQuestion { QuizId = quizId, QuestionId = mathQuestions[1].Id, Position = 2, MaxPoints = 5.00m }
                );
                await db.SaveChangesAsync();
            }
        }

        // Student mastery in Toán 11A1
        var mathMasteries = new (Guid TopicId, decimal Score, decimal Conf, int DaysAgo)[]
        {
            (topicAlgebra.Id, 0.8800m, 0.8000m, 5),
            (topicLinearEq.Id, 0.4500m, 0.7000m, 3),
            (topicLinearFunc.Id, 0.6500m, 0.6500m, 3)
        };
        foreach (var (tid, score, conf, daysAgo) in mathMasteries)
        {
            if (!await db.StudentTopicMasteries.AnyAsync(
                    m => m.StudentId == student.Id && m.ClassId == cls.Id && m.TopicId == tid))
            {
                db.StudentTopicMasteries.Add(new StudentTopicMastery
                {
                    Id = SeedGuid($"mastery:toan11:{student.Id}:{tid}"),
                    StudentId = student.Id,
                    ClassId = cls.Id,
                    TopicId = tid,
                    MasteryScore = score,
                    PreviousMasteryScore = score,
                    Trend = 0m,
                    ConfidenceLevel = conf,
                    TotalAttempts = 3,
                    CorrectCount = score > 0.80m ? 3 : (score >= 0.50m ? 2 : 1),
                    LastAssessedAt = now.AddDays(-daysAgo),
                    UpdatedAt = now.AddDays(-daysAgo)
                });
            }
        }
        await db.SaveChangesAsync();

        // Published Learning Path for student@gmail.com in Toán 11A1
        var lpId = SeedGuid("lp:toan11:student");
        var hasPublished = await db.LearningPaths.AnyAsync(
            lp => lp.StudentId == student.Id && lp.ClassId == cls.Id && lp.Status == "PUBLISHED");
        if (!hasPublished && !await db.LearningPaths.AnyAsync(lp => lp.Id == lpId))
        {
            db.LearningPaths.Add(WithId(new LearningPathEntity
            {
                StudentId = student.Id,
                ClassId = cls.Id,
                Title = "Lộ trình ôn tập Đại số & Hàm số - Toán 11A1",
                GoalSummary = "Cần củng cố Phương trình bậc nhất (45%) trước khi luyện tập nâng cao về Hàm số bậc nhất.",
                Status = "PUBLISHED",
                Source = "AI",
                Fingerprint = "math11-demo-student-published",
                PublishedAt = now.AddHours(-10),
                RowVersion = 1,
                CreatedAt = now.AddDays(-1),
                UpdatedAt = now.AddHours(-10)
            }, lpId));

            db.LearningPathItems.AddRange(
                WithId(new LearningPathItem
                {
                    LearningPathId = lpId,
                    TopicId = topicLinearEq.Id,
                    TargetMaterialId = matId,
                    TargetQuizId = quizId,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 1,
                    Reason = "Ôn lại cách biến đổi tương đương phương trình bậc nhất ax + b = 0.",
                    Status = "TODO"
                }, SeedGuid("lpi:toan11:1")),
                WithId(new LearningPathItem
                {
                    LearningPathId = lpId,
                    TopicId = topicLinearFunc.Id,
                    TargetMaterialId = matId,
                    TargetQuizId = quizId,
                    ItemType = "PRACTICE_QUIZ",
                    PriorityOrder = 2,
                    Reason = "Luyện tập xác định hệ số góc và vẽ đồ thị hàm số bậc nhất y = ax + b.",
                    Status = "IN_PROGRESS"
                }, SeedGuid("lpi:toan11:2"))
            );
            await db.SaveChangesAsync();
        }
    }

    private static async Task SeedSubjectTopics(AppDbContext db, string code,
        (string Name, string Prompt, string Correct, string Wrong)[] samples)
    {
        var subject = await db.Subjects.SingleAsync(s => s.Code == code);
        Topic? root = null, previous = null;
        for (var i = 0; i < samples.Length; i++)
        {
            var (name, _, _, _) = samples[i];
            var slug = $"demo-{code.ToLowerInvariant()}-{i}";
            var topic = await db.Topics.SingleOrDefaultAsync(t => t.SubjectId == subject.Id && t.Slug == slug);
            if (topic == null)
            {
                topic = new Topic { SubjectId = subject.Id, Name = name, Slug = slug, ParentId = root?.Id,
                    Depth = (short)(i == 0 ? 1 : 2), SortOrder = i };
                db.Topics.Add(topic);
            }
            root ??= topic;
            if (previous != null && !await db.TopicPrerequisites.AnyAsync(e =>
                e.TopicId == topic.Id && e.PrerequisiteTopicId == previous.Id))
                db.TopicPrerequisites.Add(new TopicPrerequisite { TopicId = topic.Id, PrerequisiteTopicId = previous.Id });
            previous = topic;
        }
    }

    private static async Task SeedClassroomStudentsAsync(AppDbContext db)
    {
        const int targetStudentsPerClass = 20;

        var group11A1 = new (string Email, string FullName)[]
        {
            ("smartclass.student001@example.com", "Nguyễn Văn An"),
            ("smartclass.student002@example.com", "Trần Minh Đức"),
            ("smartclass.student003@example.com", "Lê Hoàng Nam"),
            ("smartclass.student004@example.com", "Phạm Ngọc Anh"),
            ("smartclass.student005@example.com", "Đỗ Minh Quân"),
            ("smartclass.student006@example.com", "Hoàng Thu Hà"),
            ("smartclass.student007@example.com", "Vũ Đức Anh"),
            ("smartclass.student008@example.com", "Nguyễn Khánh Linh"),
            ("smartclass.student009@example.com", "Trần Hải Đăng"),
            ("smartclass.student010@example.com", "Phạm Gia Huy"),
            ("smartclass.student011@example.com", "Bùi Phương Thảo"),
            ("smartclass.student012@example.com", "Đặng Quốc Bảo"),
            ("smartclass.student013@example.com", "Ngô Ngọc Diệp"),
            ("smartclass.student014@example.com", "Dương Tuấn Kiệt"),
            ("smartclass.student015@example.com", "Võ Thanh Trúc"),
            ("smartclass.student016@example.com", "Lý Gia Bảo"),
            ("smartclass.student017@example.com", "Phan Minh Châu"),
            ("smartclass.student018@example.com", "Huỳnh Nhật Minh"),
        };

        var group11A3 = new (string Email, string FullName)[]
        {
            ("smartclass.student021@example.com", "Nguyễn Hữu Phúc"),
            ("smartclass.student022@example.com", "Trần Ngọc Bích"),
            ("smartclass.student023@example.com", "Lê Minh Khang"),
            ("smartclass.student024@example.com", "Phạm Bảo Trâm"),
            ("smartclass.student025@example.com", "Đỗ Anh Tuấn"),
            ("smartclass.student026@example.com", "Hoàng Lan Phương"),
            ("smartclass.student027@example.com", "Vũ Quang Vinh"),
            ("smartclass.student028@example.com", "Nguyễn Thùy Dương"),
            ("smartclass.student029@example.com", "Trần Hoàng Long"),
            ("smartclass.student030@example.com", "Phạm Quỳnh Như"),
            ("smartclass.student031@example.com", "Bùi Trung Hiếu"),
            ("smartclass.student032@example.com", "Đặng Mai Hương"),
            ("smartclass.student033@example.com", "Ngô Đức Thịnh"),
            ("smartclass.student034@example.com", "Dương Khánh Vy"),
            ("smartclass.student035@example.com", "Võ Thành Đạt"),
            ("smartclass.student036@example.com", "Lý Tường Vi"),
            ("smartclass.student037@example.com", "Phan Trọng Nghĩa"),
            ("smartclass.student038@example.com", "Huỳnh Mỹ Duyên"),
            ("smartclass.student039@example.com", "Cao Minh Trí"),
        };

        // Shared 11A1 student cohort for both Toán 11A1 and Tin học 11A1
        await EnsureClassStudentQuotaAsync(db, "Toán 11A1 - Học kỳ I", group11A1, targetStudentsPerClass);
        await EnsureClassStudentQuotaAsync(db, "Tin học 11A1 - Học kỳ I", group11A1, targetStudentsPerClass);
        await EnsureClassStudentQuotaAsync(db, "Toán 11A3", group11A3, targetStudentsPerClass);
    }

    private static async Task EnsureClassStudentQuotaAsync(
        AppDbContext db,
        string className,
        (string Email, string FullName)[] candidates,
        int targetStudentCount)
    {
        var cls = await db.Classes.AsNoTracking()
            .Where(c => c.Name == className)
            .OrderBy(c => c.CreatedAt)
            .FirstOrDefaultAsync();
        if (cls is null)
            return;

        var activeStudentCount = await db.ClassMembers.AsNoTracking()
            .CountAsync(m => m.ClassId == cls.Id && m.Role == "STUDENT" && m.Status == "ACTIVE");

        if (activeStudentCount >= targetStudentCount)
            return;

        var hasher = new PasswordHasher<User>();
        var now = DateTimeOffset.UtcNow;

        for (var i = 0; i < candidates.Length && activeStudentCount < targetStudentCount; i++)
        {
            var (email, fullName) = candidates[i];
            var user = await db.Users.FirstOrDefaultAsync(u => u.Email == email);
            if (user is null)
            {
                user = WithId(new User
                {
                    Email = email,
                    GoogleSub = "dev:" + email,
                    EmailVerified = true,
                    SysRole = "STUDENT",
                    FullName = fullName,
                    Status = "ACTIVE",
                    CreatedAt = now.AddDays(-25),
                    UpdatedAt = now
                }, SeedGuid($"demo-student:{email}"));
                user.PasswordHash = hasher.HashPassword(user, "Demo@123456");
                db.Users.Add(user);
            }

            var hasMembership = await db.ClassMembers.AnyAsync(m => m.ClassId == cls.Id && m.UserId == user.Id);
            if (!hasMembership)
            {
                db.ClassMembers.Add(WithId(new ClassMember
                {
                    ClassId = cls.Id,
                    UserId = user.Id,
                    Role = "STUDENT",
                    Status = "ACTIVE",
                    JoinedAt = now.AddDays(-15 + (i % 10)),
                    CreatedAt = now.AddDays(-15 + (i % 10)),
                    UpdatedAt = now
                }, SeedGuid($"member:{cls.Id}:{user.Id}")));
                activeStudentCount++;
            }
        }

        await db.SaveChangesAsync();
    }
}
