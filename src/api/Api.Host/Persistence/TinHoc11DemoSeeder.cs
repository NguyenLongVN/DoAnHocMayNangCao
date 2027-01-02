using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Modules.Analytics.Domain;
using Modules.Auth.Domain;
using Modules.Classroom.Domain;
using Modules.Exam.Domain;
using Modules.LearningPath.Domain;
using Modules.QuestionBank.Domain;

namespace Api.Host.Persistence;

internal static class TinHoc11DemoSeeder
{
    private sealed record QuestionSeed(
        string Key,
        string TopicSlug,
        string Type,
        short Difficulty,
        bool IsShared,
        string Content,
        string Explanation,
        (string Label, string Content, bool IsCorrect, string? MisconceptionTag)[]? Options,
        string[]? AcceptedAnswers,
        string? RubricCriteria);

    private sealed record MasterySeed(
        string StudentEmail,
        string TopicSlug,
        decimal MasteryScore,
        decimal? PreviousMasteryScore,
        decimal Trend,
        int ConsecutiveStrongCount,
        decimal ConfidenceLevel,
        int TotalAttempts,
        int CorrectCount,
        int DaysAgo);

    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);

    private static Guid SeedGuid(string key)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes("smartclass-cs11-demo:" + key));
        return new Guid(hash[..16]);
    }

    private static T WithId<T>(T entity, Guid id) where T : class
    {
        typeof(T).GetProperty("Id")!.SetValue(entity, id);
        return entity;
    }

    public static async Task SeedAsync(AppDbContext db, CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow;

        // 1. Demo Users (Password: Demo@123456)
        var users = await SeedUsersAsync(db, now, ct);
        var admin = users["admin@gmail.com"];
        var teacher = users["teacher@gmail.com"];
        var student = users["student@gmail.com"];
        var student1 = users["student1@gmail.com"];
        var student2 = users["student2@gmail.com"];
        var student3 = users["student3@gmail.com"];
        var student4 = users["student4@gmail.com"];
        var student5 = users["student5@gmail.com"];

        var csSubject = await db.Subjects.SingleAsync(s => s.Code == "CS", ct);

        // Safely hide legacy CS demo stub topics/questions if present on an existing dev DB
        await DeactivateLegacyCsStubAsync(db, csSubject.Id, ct);

        // 2. Topics (4 depth=1, 10 depth=2) & DAG (6 edges)
        var topics = await SeedTopicsAndDagAsync(db, csSubject.Id, ct);

        // 3. Classroom, Members
        var cls = await SeedClassroomAndMembersAsync(db, csSubject.Id, teacher.Id, users, now, ct);

        // 4. Question Bank (35 Tin học 11 questions: 24 SINGLE, 6 MULTI, 5 SHORT)
        var questions = await SeedQuestionsAsync(db, csSubject.Id, cls.Id, admin.Id, teacher.Id, topics, ct);

        // 5. Materials, Assignments, Submissions
        var materials = await SeedMaterialsAsync(db, cls.Id, teacher.Id, topics, ct);
        await SeedAssignmentsAndSubmissionsAsync(db, cls.Id, teacher.Id, topics, questions, users, now, ct);

        // 5. Quizzes, Attempts, Snapshots, Answers, Violation Logs
        var (quiz1, quiz2) = await SeedQuizzesAndAttemptsAsync(db, cls.Id, teacher.Id, topics, questions, users, now, ct);

        // 6. Mastery, Heatmap Stats, AI Jobs, Learning Paths, Notifications, Audit Logs
        await SeedMasteryAndLearningPathsAsync(
            db, cls.Id, teacher.Id, admin.Id, topics, materials, quiz1.Id, quiz2.Id, users, now, ct);
    }

    private static async Task<Dictionary<string, User>> SeedUsersAsync(
        AppDbContext db,
        DateTimeOffset now,
        CancellationToken ct)
    {
        var hasher = new PasswordHasher<User>();
        var specs = new (string Email, string Role, string FullName)[]
        {
            ("admin@gmail.com", "ADMIN", "Quản trị viên Hệ thống"),
            ("teacher@gmail.com", "TEACHER", "Thầy Nguyễn Minh Tuấn"),
            ("student@gmail.com", "STUDENT", "Trần Gia Huy"),
            ("student1@gmail.com", "STUDENT", "Lê Thị Bảo Ngọc"),
            ("student2@gmail.com", "STUDENT", "Phạm Quốc Khánh"),
            ("student3@gmail.com", "STUDENT", "Vũ Minh Anh"),
            ("student4@gmail.com", "STUDENT", "Đỗ Hoàng Nam"),
            ("student5@gmail.com", "STUDENT", "Ngô Thảo Vy"),
        };

        var result = new Dictionary<string, User>(StringComparer.OrdinalIgnoreCase);
        foreach (var (email, role, fullName) in specs)
        {
            var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email, ct);
            if (user is null)
            {
                user = WithId(new User
                {
                    Email = email,
                    GoogleSub = "dev:" + email,
                    EmailVerified = true,
                    SysRole = role,
                    FullName = fullName,
                    Status = "ACTIVE",
                    CreatedAt = now.AddDays(-35),
                    UpdatedAt = now
                }, SeedGuid($"user:{email}"));
                user.PasswordHash = hasher.HashPassword(user, "Demo@123456");
                db.Users.Add(user);
            }
            else
            {
                user.SysRole = role;
                user.FullName = fullName;
                user.EmailVerified = true;
                user.Status = "ACTIVE";
                if (string.IsNullOrEmpty(user.GoogleSub))
                    user.GoogleSub = "dev:" + email;
                if (string.IsNullOrEmpty(user.PasswordHash))
                    user.PasswordHash = hasher.HashPassword(user, "Demo@123456");
                user.UpdatedAt = now;
            }
            result[email] = user;
        }

        await db.SaveChangesAsync(ct);
        return result;
    }

    private static async Task DeactivateLegacyCsStubAsync(AppDbContext db, Guid csSubjectId, CancellationToken ct)
    {
        var legacyTopics = await db.Topics
            .Where(t => t.SubjectId == csSubjectId && t.Slug.StartsWith("demo-cs-") && t.IsActive)
            .ToListAsync(ct);

        if (legacyTopics.Count == 0)
            return;

        foreach (var t in legacyTopics)
            t.IsActive = false;

        var legacyPrompts = new[]
        {
            "Một byte gồm bao nhiêu bit?",
            "Kiểu nào lưu giá trị đúng hoặc sai?",
            "Trong Python, 7 % 3 bằng bao nhiêu?",
            "Từ khóa nào mở đầu câu điều kiện trong Python?",
            "Trong Python, range(3) tạo ra bao nhiêu giá trị?"
        };

        var legacyQuestions = await db.Questions
            .Where(q => q.SubjectId == csSubjectId && legacyPrompts.Contains(q.Content) && q.Status == "ACTIVE")
            .ToListAsync(ct);

        foreach (var q in legacyQuestions)
            q.Status = "ARCHIVED";

        await db.SaveChangesAsync(ct);
    }

    private static async Task<Dictionary<string, Topic>> SeedTopicsAndDagAsync(
        AppDbContext db,
        Guid csSubjectId,
        CancellationToken ct)
    {
        var parents = new (string Slug, string Name, int SortOrder)[]
        {
            ("cs11-system-os", "Chủ đề 1: Hệ thống máy tính và Hệ điều hành", 1),
            ("cs11-internet-safety", "Chủ đề 2: Tổ chức lưu trữ và An toàn trên Internet", 2),
            ("cs11-relational-db", "Chủ đề 3: Cơ sở dữ liệu quan hệ (SQL)", 3),
            ("cs11-dsa-python", "Chủ đề 4: Cấu trúc dữ liệu và Thuật toán (Python)", 4)
        };

        var map = new Dictionary<string, Topic>(StringComparer.OrdinalIgnoreCase);

        foreach (var (slug, name, sortOrder) in parents)
        {
            var topic = await db.Topics.SingleOrDefaultAsync(
                t => t.SubjectId == csSubjectId && t.Slug == slug, ct);
            if (topic is null)
            {
                topic = WithId(new Topic
                {
                    SubjectId = csSubjectId,
                    ParentId = null,
                    Name = name,
                    Slug = slug,
                    Depth = 1,
                    SortOrder = sortOrder,
                    IsActive = true
                }, SeedGuid($"topic:{slug}"));
                db.Topics.Add(topic);
            }
            map[slug] = topic;
        }
        await db.SaveChangesAsync(ct);

        var children = new (string Slug, string ParentSlug, string Name, int SortOrder)[]
        {
            ("cs11-os", "cs11-system-os", "Hệ điều hành và Phần mềm nguồn mở", 1),
            ("cs11-logic", "cs11-system-os", "Bên trong máy tính và Mạch logic cơ bản", 2),
            ("cs11-net", "cs11-internet-safety", "Lưu trữ trực tuyến, Tìm kiếm và Giao tiếp an toàn", 3),
            ("cs11-db-concept", "cs11-relational-db", "Khái niệm CSDL và Hệ quản trị CSDL", 4),
            ("cs11-db-key", "cs11-relational-db", "Bảng, Khóa chính và Khóa ngoại", 5),
            ("cs11-sql-basic", "cs11-relational-db", "Truy vấn SQL cơ bản (SELECT, WHERE, ORDER BY)", 6),
            ("cs11-sql-join", "cs11-relational-db", "Truy vấn SQL nâng cao (JOIN, GROUP BY, Hàm gộp)", 7),
            ("cs11-array", "cs11-dsa-python", "Mảng một chiều và Mảng hai chiều", 8),
            ("cs11-search-sort", "cs11-dsa-python", "Thuật toán Tìm kiếm (Tuần tự, Nhị phân) và Sắp xếp", 9),
            ("cs11-complexity", "cs11-dsa-python", "Đệ quy và Đánh giá độ phức tạp thuật toán", 10)
        };

        foreach (var (slug, parentSlug, name, sortOrder) in children)
        {
            var topic = await db.Topics.SingleOrDefaultAsync(
                t => t.SubjectId == csSubjectId && t.Slug == slug, ct);
            if (topic is null)
            {
                topic = WithId(new Topic
                {
                    SubjectId = csSubjectId,
                    ParentId = map[parentSlug].Id,
                    Name = name,
                    Slug = slug,
                    Depth = 2,
                    SortOrder = sortOrder,
                    IsActive = true
                }, SeedGuid($"topic:{slug}"));
                db.Topics.Add(topic);
            }
            map[slug] = topic;
        }
        await db.SaveChangesAsync(ct);

        // DAG prerequisites: prerequisite -> topic
        var edges = new (string PrereqSlug, string TargetSlug)[]
        {
            ("cs11-os", "cs11-logic"),
            ("cs11-db-concept", "cs11-db-key"),
            ("cs11-db-key", "cs11-sql-basic"),
            ("cs11-sql-basic", "cs11-sql-join"),
            ("cs11-array", "cs11-search-sort"),
            ("cs11-search-sort", "cs11-complexity")
        };

        foreach (var (prereqSlug, targetSlug) in edges)
        {
            var prereqId = map[prereqSlug].Id;
            var targetId = map[targetSlug].Id;
            if (!await db.TopicPrerequisites.AnyAsync(
                    tp => tp.TopicId == targetId && tp.PrerequisiteTopicId == prereqId, ct))
            {
                db.TopicPrerequisites.Add(new TopicPrerequisite
                {
                    TopicId = targetId,
                    PrerequisiteTopicId = prereqId
                });
            }
        }
        await db.SaveChangesAsync(ct);

        return map;
    }

    private static async Task<Dictionary<string, Question>> SeedQuestionsAsync(
        AppDbContext db,
        Guid csSubjectId,
        Guid classId,
        Guid adminId,
        Guid teacherId,
        Dictionary<string, Topic> topics,
        CancellationToken ct)
    {
        var defs = GetQuestionSeeds();
        var map = new Dictionary<string, Question>(StringComparer.OrdinalIgnoreCase);

        foreach (var def in defs)
        {
            var expectedId = SeedGuid($"question:{def.Key}");
            var existing = await db.Questions.SingleOrDefaultAsync(
                q => q.Id == expectedId || (q.SubjectId == csSubjectId && q.Content == def.Content), ct);

            if (existing is not null)
            {
                if (existing.Visibility != "PRIVATE" || existing.ClassId != classId || existing.CreatedBy != teacherId)
                {
                    existing.ClassId = classId;
                    existing.CreatedBy = teacherId;
                    existing.Visibility = "PRIVATE";
                }
                map[def.Key] = existing;
                continue;
            }

            var rubricPayload = BuildRubricJson(def);
            var acceptedJson = def.AcceptedAnswers is { Length: > 0 }
                ? JsonSerializer.Serialize(def.AcceptedAnswers, JsonOpts)
                : null;

            var question = WithId(new Question
            {
                SubjectId = csSubjectId,
                ClassId = classId,
                CreatedBy = teacherId,
                Type = def.Type,
                Content = def.Content,
                Explanation = def.Explanation,
                Difficulty = def.Difficulty,
                AcceptedAnswers = acceptedJson,
                GradingRubric = rubricPayload,
                Version = 1,
                Status = "ACTIVE",
                Visibility = "PRIVATE",
                RowVersion = 1
            }, expectedId);
            db.Questions.Add(question);

            db.QuestionTopics.Add(new QuestionTopic
            {
                QuestionId = question.Id,
                TopicId = topics[def.TopicSlug].Id,
                Weight = 1.00m
            });

            if (def.Options is { Length: > 0 })
            {
                for (var i = 0; i < def.Options.Length; i++)
                {
                    var opt = def.Options[i];
                    db.QuestionOptions.Add(new QuestionOption
                    {
                        Id = SeedGuid($"qopt:{def.Key}:{i + 1}"),
                        QuestionId = question.Id,
                        Label = opt.Label,
                        Content = opt.Content,
                        IsCorrect = opt.IsCorrect,
                        Position = i + 1
                    });
                }
            }

            map[def.Key] = question;
        }

        await db.SaveChangesAsync(ct);
        return map;
    }

    private static string? BuildRubricJson(QuestionSeed def)
    {
        var tags = def.Options?
            .Where(o => !o.IsCorrect && !string.IsNullOrWhiteSpace(o.MisconceptionTag))
            .ToDictionary(o => o.Label, o => o.MisconceptionTag!);

        if (string.IsNullOrWhiteSpace(def.RubricCriteria) && (tags is null || tags.Count == 0))
            return null;

        if (!string.IsNullOrWhiteSpace(def.RubricCriteria) && tags is { Count: > 0 })
            return JsonSerializer.Serialize(new { criteria = def.RubricCriteria, misconception_tags = tags }, JsonOpts);

        if (!string.IsNullOrWhiteSpace(def.RubricCriteria))
            return JsonSerializer.Serialize(new { criteria = def.RubricCriteria }, JsonOpts);

        return JsonSerializer.Serialize(new { misconception_tags = tags }, JsonOpts);
    }

    private static async Task<ClassroomClass> SeedClassroomAndMembersAsync(
        AppDbContext db,
        Guid csSubjectId,
        Guid teacherId,
        Dictionary<string, User> users,
        DateTimeOffset now,
        CancellationToken ct)
    {
        const string joinCode = "TIN11A1K";
        var classId = SeedGuid("class:tin11a1");
        var cls = await db.Classes.FirstOrDefaultAsync(c => c.Id == classId || c.JoinCode == joinCode, ct);
        if (cls is null)
        {
            cls = WithId(new ClassroomClass
            {
                SubjectId = csSubjectId,
                OwnerTeacherId = teacherId,
                JoinCode = joinCode,
                JoinCodeExpiresAt = null,
                Name = "Tin học 11A1 - Học kỳ I",
                Description = "Lớp học môn Tin học 11 (GDPT 2018): Hệ điều hành, CSDL quan hệ (SQL) và Thuật toán Python.",
                Status = "ACTIVE",
                Settings = """{"require_approval":true,"allow_late":true,"max_violations":5,"auto_submit_on_limit":true,"show_result_policy":"IMMEDIATE","show_correct_answers":true,"ai_auto_approve":false,"ai_daily_quota":50}""",
                RowVersion = 1,
                CreatedAt = now.AddDays(-30),
                UpdatedAt = now
            }, SeedGuid("class:tin11a1"));
            db.Classes.Add(cls);
            await db.SaveChangesAsync(ct);
        }
        else if (cls.JoinCodeExpiresAt is not null)
        {
            cls.JoinCodeExpiresAt = null;
            cls.UpdatedAt = now;
            await db.SaveChangesAsync(ct);
        }

        var memberSpecs = new (string Email, string Role, string Status, int? JoinedDaysAgo)[]
        {
            ("teacher@gmail.com", "TEACHER", "ACTIVE", 30),
            ("student@gmail.com", "STUDENT", "ACTIVE", 28),
            ("student1@gmail.com", "STUDENT", "ACTIVE", 28),
            ("student2@gmail.com", "STUDENT", "ACTIVE", 28),
            ("student3@gmail.com", "STUDENT", "ACTIVE", 27),
            ("student4@gmail.com", "STUDENT", "ACTIVE", 10),
            ("student5@gmail.com", "STUDENT", "PENDING", null)
        };

        foreach (var (email, role, status, joinedDaysAgo) in memberSpecs)
        {
            var userId = users[email].Id;
            if (!await db.ClassMembers.AnyAsync(m => m.ClassId == cls.Id && m.UserId == userId, ct))
            {
                db.ClassMembers.Add(WithId(new ClassMember
                {
                    ClassId = cls.Id,
                    UserId = userId,
                    Role = role,
                    Status = status,
                    JoinedAt = joinedDaysAgo.HasValue ? now.AddDays(-joinedDaysAgo.Value) : null,
                    CreatedAt = now.AddDays(-(joinedDaysAgo ?? 1)),
                    UpdatedAt = now
                }, SeedGuid($"member:{cls.Id}:{email}")));
            }
        }
        await db.SaveChangesAsync(ct);

        return cls;
    }

    private static async Task<Dictionary<string, Material>> SeedMaterialsAsync(
        AppDbContext db,
        Guid classId,
        Guid teacherId,
        Dictionary<string, Topic> topics,
        CancellationToken ct)
    {
        var specs = new (string Key, string Title, string Description, string Type, string Url, string[] TopicSlugs)[]
        {
            (
                "mat-1",
                "Tổng quan Hệ điều hành & Cổng logic cơ bản",
                "Video hệ thống hóa chức năng hệ điều hành, giấy phép phần mềm nguồn mở (GPL/MIT) và bảng chân trị cổng AND, OR, NOT, XOR.",
                "VIDEO",
                "https://www.youtube.com/watch?v=26QPDBe-NB8",
                ["cs11-os", "cs11-logic"]
            ),
            (
                "mat-2",
                "Thiết kế Bảng, Khóa chính và Khóa ngoại trong CSDL quan hệ",
                "Hướng dẫn phân biệt khóa chính (PRIMARY KEY), khóa ngoại (FOREIGN KEY) và ràng buộc toàn vẹn tham chiếu qua bài toán Quản lý Thư viện.",
                "VIDEO",
                "https://www.youtube.com/watch?v=ztHopE5Wnpc",
                ["cs11-db-concept", "cs11-db-key"]
            ),
            (
                "mat-3",
                "Thực hành truy vấn SQL cơ bản với SELECT và WHERE",
                "Tài liệu hướng dẫn cú pháp SELECT, DISTINCT, WHERE, AND/OR, LIKE và ORDER BY kèm ví dụ minh họa trực quan.",
                "LINK",
                "https://www.w3schools.com/sql/sql_where.asp",
                ["cs11-sql-basic"]
            ),
            (
                "mat-4",
                "Thành thạo JOIN và GROUP BY trong SQL",
                "Phân biệt INNER JOIN, LEFT JOIN, cách gom nhóm với GROUP BY và lọc sau gom nhóm bằng HAVING.",
                "VIDEO",
                "https://www.youtube.com/watch?v=9yeOJ0ZMUYw",
                ["cs11-sql-join"]
            ),
            (
                "mat-5",
                "Mảng 1 chiều, 2 chiều và Thuật toán Tìm kiếm Nhị phân",
                "Minh họa cấu trúc danh sách trong Python và từng bước chia đôi không gian tìm kiếm O(log n).",
                "VIDEO",
                "https://www.youtube.com/watch?v=P3YID7liBug",
                ["cs11-array", "cs11-search-sort"]
            ),
            (
                "mat-6",
                "Đệ quy và cách đánh giá độ phức tạp thuật toán Big-O",
                "Tổng hợp quy tắc tính độ phức tạp thời gian O(1), O(log n), O(n), O(n log n), O(n^2) và điều kiện dừng của hàm đệ quy.",
                "LINK",
                "https://docs.python.org/3/tutorial/controlflow.html#defining-functions",
                ["cs11-complexity"]
            )
        };

        var map = new Dictionary<string, Material>(StringComparer.OrdinalIgnoreCase);
        foreach (var spec in specs)
        {
            var expectedId = SeedGuid($"material:{spec.Key}");
            var mat = await db.Materials.SingleOrDefaultAsync(
                m => m.Id == expectedId || (m.ClassId == classId && m.Title == spec.Title), ct);

            if (mat is null)
            {
                mat = WithId(new Material
                {
                    ClassId = classId,
                    UploadedBy = teacherId,
                    Title = spec.Title,
                    Description = spec.Description,
                    MaterialType = spec.Type,
                    ExternalUrl = spec.Url,
                    ScanStatus = "CLEAN",
                    IsPublished = true,
                    IsActive = true
                }, expectedId);
                db.Materials.Add(mat);

                foreach (var slug in spec.TopicSlugs)
                {
                    db.MaterialTopics.Add(new MaterialTopic
                    {
                        MaterialId = mat.Id,
                        TopicId = topics[slug].Id
                    });
                }
            }
            map[spec.Key] = mat;
        }

        await db.SaveChangesAsync(ct);
        return map;
    }

    private static async Task SeedAssignmentsAndSubmissionsAsync(
        AppDbContext db,
        Guid classId,
        Guid teacherId,
        Dictionary<string, Topic> topics,
        Dictionary<string, Question> questions,
        Dictionary<string, User> users,
        DateTimeOffset now,
        CancellationToken ct)
    {
        // Assignment 1 (Past due & Closed, with graded submissions)
        var a1Id = SeedGuid("assignment:cs11-a1");
        var a1Title = "Bài tập 1: Thiết kế lược đồ CSDL Quản lý Thư viện";
        var a1 = await db.Assignments.SingleOrDefaultAsync(
            a => a.Id == a1Id || (a.ClassId == classId && a.Title == a1Title), ct);

        if (a1 is null)
        {
            a1 = WithId(new Assignment
            {
                ClassId = classId,
                CreatedBy = teacherId,
                Title = a1Title,
                AssignmentType = "HOMEWORK",
                Description = "Xác định thực thể, khóa chính và khóa ngoại cho hệ thống mượn trả sách tại thư viện trường.",
                Instructions = "Hoàn thành 2 câu hỏi phân tích khóa chính/khóa ngoại dưới đây. Tổng điểm tối đa 10.",
                MaxScore = 10.00m,
                OpenAt = now.AddDays(-18),
                DueAt = now.AddDays(-5),
                CloseAt = now.AddDays(-2),
                AllowLate = true,
                ShowCorrectAnswers = true,
                PublishGradesPolicy = "AFTER_GRADING",
                Status = "CLOSED",
                IsActive = true,
                RowVersion = 1,
                CreatedAt = now.AddDays(-18),
                UpdatedAt = now.AddDays(-2)
            }, a1Id);
            db.Assignments.Add(a1);

            db.AssignmentTopics.AddRange(
                new AssignmentTopic { AssignmentId = a1.Id, TopicId = topics["cs11-db-key"].Id, Weight = 0.60m },
                new AssignmentTopic { AssignmentId = a1.Id, TopicId = topics["cs11-db-concept"].Id, Weight = 0.40m }
            );
        }
        await db.SaveChangesAsync(ct);

        var a1q1Id = SeedGuid("assignq:a1:1");
        var a1q2Id = SeedGuid("assignq:a1:2");
        if (!await db.AssignmentQuestions.AnyAsync(q => q.AssignmentId == a1.Id, ct))
        {
            var srcQ1 = questions["cs11-q12"];
            var srcQ1Opts = await db.QuestionOptions.AsNoTracking()
                .Where(o => o.QuestionId == srcQ1.Id).OrderBy(o => o.Position).ToListAsync(ct);

            var a1q1 = WithId(new AssignmentQuestion
            {
                AssignmentId = a1.Id,
                SourceQuestionId = srcQ1.Id,
                TopicId = topics["cs11-db-key"].Id,
                Position = 1,
                QuestionType = "SINGLE",
                Content = srcQ1.Content,
                OptionsJson = JsonSerializer.Serialize(srcQ1Opts.Select(o => new
                {
                    id = o.Id.ToString(),
                    label = o.Label,
                    content = o.Content,
                    isCorrect = o.IsCorrect,
                    position = o.Position
                }), JsonOpts),
                Explanation = srcQ1.Explanation,
                MaxPoints = 4.00m,
                Version = 1,
                IsActive = true
            }, a1q1Id);

            var a1q2 = WithId(new AssignmentQuestion
            {
                AssignmentId = a1.Id,
                TopicId = topics["cs11-db-key"].Id,
                Position = 2,
                QuestionType = "SHORT",
                Content = "Trong bảng PhieuMuon(MaPhieu, MaDocGia, MaSach, NgayMuon), hai cột nào đóng vai trò là khóa ngoại tham chiếu đến bảng DocGia và Sach?",
                AcceptedAnswersJson = JsonSerializer.Serialize(new[] { "MaDocGia, MaSach", "MaDocGia và MaSach" }, JsonOpts),
                GradingRubricJson = JsonSerializer.Serialize(new { criteria = "Nêu đúng cả hai thuộc tính MaDocGia và MaSach (6 điểm; mỗi khóa ngoại đúng 3 điểm)." }, JsonOpts),
                Explanation = "MaDocGia tham chiếu tới DocGia(MaDocGia) và MaSach tham chiếu tới Sach(MaSach).",
                MaxPoints = 6.00m,
                Version = 1,
                IsActive = true
            }, a1q2Id);

            db.AssignmentQuestions.AddRange(a1q1, a1q2);
            await db.SaveChangesAsync(ct);

            var publicOptsJson = JsonSerializer.Serialize(srcQ1Opts.Select(o => new
            {
                id = o.Id.ToString(),
                label = o.Label,
                content = o.Content,
                position = o.Position
            }), JsonOpts);

            var wrongOpt = srcQ1Opts.First(o => !o.IsCorrect);
            var correctOpt = srcQ1Opts.First(o => o.IsCorrect);

            var subSpecs = new (string Email, bool Q1Right, string Q2Text, decimal Q2Points, string Feedback, int DaysAgo)[]
            {
                ("student@gmail.com", false, "MaPhieu", 2.00m, "Em nhầm giữa khóa chính (MaPhieu) và khóa ngoại (MaDocGia, MaSach). Cần ôn lại bài Khóa bảng.", 7),
                ("student1@gmail.com", true, "MaDocGia, MaSach", 6.00m, "Phân tích chính xác cả khóa chính lẫn khóa ngoại.", 8),
                ("student2@gmail.com", true, "MaDocGia và MaSach", 4.50m, "Đúng khóa ngoại, cần giải thích thêm ràng buộc tham chiếu.", 6)
            };

            foreach (var spec in subSpecs)
            {
                var studentId = users[spec.Email].Id;
                if (await db.Submissions.AnyAsync(s => s.AssignmentId == a1.Id && s.StudentId == studentId, ct))
                    continue;

                var q1Pts = spec.Q1Right ? 4.00m : 0m;
                var total = q1Pts + spec.Q2Points;
                var subId = SeedGuid($"sub:a1:{spec.Email}");
                var subTime = now.AddDays(-spec.DaysAgo);

                db.Submissions.Add(WithId(new Submission
                {
                    AssignmentId = a1.Id,
                    StudentId = studentId,
                    Version = 1,
                    ScanStatus = "CLEAN",
                    IsLate = false,
                    Status = "GRADED",
                    NeedsManualGrading = false,
                    GradesPublished = true,
                    Score = total,
                    Feedback = spec.Feedback,
                    SubmittedAt = subTime,
                    GradedAt = subTime.AddHours(4),
                    GradedBy = teacherId,
                    CreatedAt = subTime,
                    UpdatedAt = subTime.AddHours(4)
                }, subId));

                db.SubmissionAnswers.AddRange(
                    new SubmissionAnswer
                    {
                        Id = SeedGuid($"subans:a1:{spec.Email}:1"),
                        SubmissionId = subId,
                        AssignmentQuestionId = a1q1.Id,
                        QuestionVersion = 1,
                        QuestionTypeSnapshot = "SINGLE",
                        ContentSnapshot = a1q1.Content,
                        OptionsSnapshot = publicOptsJson,
                        MaxPointsSnapshot = 4.00m,
                        SelectedOptionIdsJson = JsonSerializer.Serialize(new[] { (spec.Q1Right ? correctOpt : wrongOpt).Id.ToString() }),
                        ClientSeq = 1,
                        GradingStatus = "AUTO_GRADED",
                        AwardedPoints = q1Pts,
                        IsCorrect = spec.Q1Right,
                        GradedAt = subTime,
                        UpdatedAt = subTime
                    },
                    new SubmissionAnswer
                    {
                        Id = SeedGuid($"subans:a1:{spec.Email}:2"),
                        SubmissionId = subId,
                        AssignmentQuestionId = a1q2.Id,
                        QuestionVersion = 1,
                        QuestionTypeSnapshot = "SHORT",
                        ContentSnapshot = a1q2.Content,
                        MaxPointsSnapshot = 6.00m,
                        TextAnswer = spec.Q2Text,
                        ClientSeq = 2,
                        GradingStatus = "GRADED",
                        AwardedPoints = spec.Q2Points,
                        IsCorrect = spec.Q2Points == 6.00m,
                        Feedback = spec.Feedback,
                        GradedBy = teacherId,
                        GradedAt = subTime.AddHours(4),
                        UpdatedAt = subTime.AddHours(4)
                    }
                );
            }
            await db.SaveChangesAsync(ct);
        }

        // Assignment 2 (Open +7 days for live student submission demo)
        var a2Id = SeedGuid("assignment:cs11-a2");
        var a2Title = "Bài tập 2: Cài đặt thuật toán Tìm kiếm nhị phân bằng Python";
        var a2 = await db.Assignments.SingleOrDefaultAsync(
            a => a.Id == a2Id || (a.ClassId == classId && a.Title == a2Title), ct);

        if (a2 is null)
        {
            a2 = WithId(new Assignment
            {
                ClassId = classId,
                CreatedBy = teacherId,
                Title = a2Title,
                AssignmentType = "HOMEWORK",
                Description = "Thực hành viết hàm tìm kiếm nhị phân (Binary Search) trên mảng đã sắp xếp tăng dần.",
                Instructions = "Trả lời câu hỏi lý thuyết và viết đoạn mã/giải thích điều kiện cập nhật biên left, right trong Python.",
                MaxScore = 10.00m,
                OpenAt = now.AddDays(-2),
                DueAt = now.AddDays(7),
                CloseAt = now.AddDays(10),
                AllowLate = true,
                ShowCorrectAnswers = true,
                PublishGradesPolicy = "AFTER_GRADING",
                Status = "PUBLISHED",
                IsActive = true,
                RowVersion = 1,
                CreatedAt = now.AddDays(-2),
                UpdatedAt = now
            }, a2Id);
            db.Assignments.Add(a2);

            db.AssignmentTopics.AddRange(
                new AssignmentTopic { AssignmentId = a2.Id, TopicId = topics["cs11-search-sort"].Id, Weight = 0.70m },
                new AssignmentTopic { AssignmentId = a2.Id, TopicId = topics["cs11-array"].Id, Weight = 0.30m }
            );
            await db.SaveChangesAsync(ct);
        }

        if (!await db.AssignmentQuestions.AnyAsync(q => q.AssignmentId == a2.Id, ct))
        {
            var srcQ29 = questions["cs11-q29"];
            var srcQ29Opts = await db.QuestionOptions.AsNoTracking()
                .Where(o => o.QuestionId == srcQ29.Id).OrderBy(o => o.Position).ToListAsync(ct);

            db.AssignmentQuestions.AddRange(
                WithId(new AssignmentQuestion
                {
                    AssignmentId = a2.Id,
                    SourceQuestionId = srcQ29.Id,
                    TopicId = topics["cs11-search-sort"].Id,
                    Position = 1,
                    QuestionType = "SINGLE",
                    Content = srcQ29.Content,
                    OptionsJson = JsonSerializer.Serialize(srcQ29Opts.Select(o => new
                    {
                        id = o.Id.ToString(),
                        label = o.Label,
                        content = o.Content,
                        isCorrect = o.IsCorrect,
                        position = o.Position
                    }), JsonOpts),
                    Explanation = srcQ29.Explanation,
                    MaxPoints = 4.00m,
                    Version = 1,
                    IsActive = true
                }, SeedGuid("assignq:a2:1")),
                WithId(new AssignmentQuestion
                {
                    AssignmentId = a2.Id,
                    SourceQuestionId = questions["cs11-q32"].Id,
                    TopicId = topics["cs11-search-sort"].Id,
                    Position = 2,
                    QuestionType = "SHORT",
                    Content = questions["cs11-q32"].Content,
                    AcceptedAnswersJson = questions["cs11-q32"].AcceptedAnswers,
                    GradingRubricJson = questions["cs11-q32"].GradingRubric,
                    Explanation = questions["cs11-q32"].Explanation,
                    MaxPoints = 6.00m,
                    Version = 1,
                    IsActive = true
                }, SeedGuid("assignq:a2:2"))
            );
            await db.SaveChangesAsync(ct);
        }
    }

    private static async Task<(Quiz Quiz1, Quiz Quiz2)> SeedQuizzesAndAttemptsAsync(
        AppDbContext db,
        Guid classId,
        Guid teacherId,
        Dictionary<string, Topic> topics,
        Dictionary<string, Question> questions,
        Dictionary<string, User> users,
        DateTimeOffset now,
        CancellationToken ct)
    {
        // Quiz 1: CLOSED (14 days ago), 8 questions * 1.25 = 10.00
        var q1Id = SeedGuid("quiz:cs11-quiz1");
        const string q1Title = "Kiểm tra 15 phút: Hệ điều hành & Nền tảng CSDL";
        var quiz1 = await db.Quizzes.SingleOrDefaultAsync(
            q => q.Id == q1Id || (q.ClassId == classId && q.Title == q1Title), ct);

        var quiz1QuestionKeys = new[]
        {
            "cs11-q01", "cs11-q02", // CS11-OS
            "cs11-q08",             // CS11-NET
            "cs11-q11", "cs11-q12", // CS11-DB-CONCEPT
            "cs11-q14", "cs11-q15", "cs11-q17" // CS11-DB-KEY
        };

        if (quiz1 is null)
        {
            quiz1 = WithId(new Quiz
            {
                ClassId = classId,
                CreatedBy = teacherId,
                Title = q1Title,
                Description = "Bài kiểm tra đánh giá nền tảng Hệ điều hành và Cơ sở dữ liệu quan hệ.",
                SelectionMode = "MANUAL",
                MaxScore = 10.00m,
                DurationMinutes = 15,
                MaxAttempts = 1,
                OpenAt = now.AddDays(-16),
                CloseAt = now.AddDays(-14),
                StrictClose = true,
                ShuffleQuestions = false,
                ShuffleOptions = false,
                ShowResultPolicy = "IMMEDIATE",
                ShowCorrectAnswers = true,
                MaxViolations = 5,
                AutoSubmitOnLimit = true,
                Status = "CLOSED",
                RowVersion = 1,
                CreatedAt = now.AddDays(-16),
                UpdatedAt = now.AddDays(-14)
            }, q1Id);
            db.Quizzes.Add(quiz1);

            for (var i = 0; i < quiz1QuestionKeys.Length; i++)
            {
                db.QuizQuestions.Add(new QuizQuestion
                {
                    QuizId = quiz1.Id,
                    QuestionId = questions[quiz1QuestionKeys[i]].Id,
                    Position = i + 1,
                    MaxPoints = 1.25m
                });
            }
            await db.SaveChangesAsync(ct);
        }

        // Quiz 2: PUBLISHED (open -3d .. +7d), 10 questions * 1.00 = 10.00
        var q2Id = SeedGuid("quiz:cs11-quiz2");
        const string q2Title = "Kiểm tra giữa kỳ I: Truy vấn SQL & Thuật toán";
        var quiz2 = await db.Quizzes.SingleOrDefaultAsync(
            q => q.Id == q2Id || (q.ClassId == classId && q.Title == q2Title), ct);

        var quiz2QuestionKeys = new[]
        {
            "cs11-q16",             // CS11-DB-KEY (SINGLE)
            "cs11-q18", "cs11-q21", // CS11-SQL-BASIC (SINGLE, SHORT)
            "cs11-q22", "cs11-q24", // CS11-SQL-JOIN (SINGLE, MULTI)
            "cs11-q26", "cs11-q28", // CS11-ARRAY (SINGLE, SHORT)
            "cs11-q29", "cs11-q31", // CS11-SEARCH-SORT (SINGLE, MULTI)
            "cs11-q35"              // CS11-COMPLEXITY (SHORT -> used for NEEDS_MANUAL on student3)
        };

        if (quiz2 is null)
        {
            quiz2 = WithId(new Quiz
            {
                ClassId = classId,
                CreatedBy = teacherId,
                Title = q2Title,
                Description = "Đánh giá kỹ năng viết truy vấn SQL và phân tích thuật toán tìm kiếm, sắp xếp bằng Python.",
                SelectionMode = "MANUAL",
                MaxScore = 10.00m,
                DurationMinutes = 45,
                MaxAttempts = 2,
                OpenAt = now.AddDays(-3),
                CloseAt = now.AddDays(7),
                StrictClose = true,
                ShuffleQuestions = true,
                ShuffleOptions = true,
                ShowResultPolicy = "IMMEDIATE",
                ShowCorrectAnswers = true,
                MaxViolations = 5,
                AutoSubmitOnLimit = true,
                Status = "PUBLISHED",
                RowVersion = 1,
                CreatedAt = now.AddDays(-3),
                UpdatedAt = now
            }, q2Id);
            db.Quizzes.Add(quiz2);

            for (var i = 0; i < quiz2QuestionKeys.Length; i++)
            {
                db.QuizQuestions.Add(new QuizQuestion
                {
                    QuizId = quiz2.Id,
                    QuestionId = questions[quiz2QuestionKeys[i]].Id,
                    Position = i + 1,
                    MaxPoints = 1.00m
                });
            }
            await db.SaveChangesAsync(ct);
        }

        // Quiz 3: DRAFT MATRIX
        var q3Id = SeedGuid("quiz:cs11-quiz3");
        const string q3Title = "Đề ôn tập cuối kỳ Tin học 11 (Ma trận)";
        if (!await db.Quizzes.AnyAsync(q => q.Id == q3Id || (q.ClassId == classId && q.Title == q3Title), ct))
        {
            var matrixCells = new[]
            {
                new { TopicId = topics["cs11-os"].Id, Difficulty = (short)1, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-logic"].Id, Difficulty = (short)2, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-net"].Id, Difficulty = (short)1, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-db-concept"].Id, Difficulty = (short)1, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-db-key"].Id, Difficulty = (short)2, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-sql-basic"].Id, Difficulty = (short)1, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-sql-join"].Id, Difficulty = (short)3, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-array"].Id, Difficulty = (short)1, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-search-sort"].Id, Difficulty = (short)2, Count = 1, PointsPerQuestion = 1.00m },
                new { TopicId = topics["cs11-complexity"].Id, Difficulty = (short)3, Count = 1, PointsPerQuestion = 1.00m }
            };

            db.Quizzes.Add(WithId(new Quiz
            {
                ClassId = classId,
                CreatedBy = teacherId,
                Title = q3Title,
                Description = "Đề ma trận tổng hợp 10 chủ đề Tin học 11 phục vụ ôn tập cuối kỳ.",
                SelectionMode = "MATRIX",
                Matrix = JsonSerializer.Serialize(matrixCells),
                MaxScore = 10.00m,
                DurationMinutes = 45,
                MaxAttempts = 2,
                StrictClose = true,
                ShuffleQuestions = true,
                ShuffleOptions = true,
                ShowResultPolicy = "IMMEDIATE",
                ShowCorrectAnswers = true,
                MaxViolations = 5,
                AutoSubmitOnLimit = true,
                Status = "DRAFT",
                RowVersion = 1,
                CreatedAt = now.AddDays(-1),
                UpdatedAt = now
            }, q3Id));
            await db.SaveChangesAsync(ct);
        }

        // Hydrate question options & topics for snapshot generation
        var allQIds = quiz1QuestionKeys.Concat(quiz2QuestionKeys).Select(k => questions[k].Id).Distinct().ToList();
        var optionsByQ = (await db.QuestionOptions.AsNoTracking()
                .Where(o => allQIds.Contains(o.QuestionId))
                .OrderBy(o => o.Position)
                .ToListAsync(ct))
            .GroupBy(o => o.QuestionId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var topicsByQ = (await db.QuestionTopics.AsNoTracking()
                .Where(t => allQIds.Contains(t.QuestionId))
                .ToListAsync(ct))
            .GroupBy(t => t.QuestionId)
            .ToDictionary(g => g.Key, g => g.ToList());

        // Seed Quiz 1 attempts (14 days ago)
        await SeedAttemptAsync(db, quiz1, quiz1QuestionKeys, 1.25m, questions, optionsByQ, topicsByQ,
            users["student@gmail.com"].Id, "s0-q1", now.AddDays(-14), 11,
            new[] { true, true, true, true, true, false, false, false }, // 5/8 = 6.25 (fails all CS11-DB-KEY)
            manualShortIndex: null, manualText: null, violationScore: 0, flagged: false, ct);

        await SeedAttemptAsync(db, quiz1, quiz1QuestionKeys, 1.25m, questions, optionsByQ, topicsByQ,
            users["student1@gmail.com"].Id, "s1-q1", now.AddDays(-14), 10,
            new[] { true, true, true, true, true, true, true, true }, // 8/8 = 10.00
            null, null, 0, false, ct);

        await SeedAttemptAsync(db, quiz1, quiz1QuestionKeys, 1.25m, questions, optionsByQ, topicsByQ,
            users["student2@gmail.com"].Id, "s2-q1", now.AddDays(-14), 12,
            new[] { true, true, true, true, true, true, false, true }, // 7/8 = 8.75 (strong start)
            null, null, 0, false, ct);

        await SeedAttemptAsync(db, quiz1, quiz1QuestionKeys, 1.25m, questions, optionsByQ, topicsByQ,
            users["student3@gmail.com"].Id, "s3-q1", now.AddDays(-14), 13,
            new[] { true, true, false, true, false, true, true, false }, // 5/8 = 6.25
            null, null, 0, false, ct);

        // student4: only answered 1 CS11-OS question (INSUFFICIENT_DATA)
        await SeedAttemptAsync(db, quiz1, quiz1QuestionKeys, 1.25m, questions, optionsByQ, topicsByQ,
            users["student4@gmail.com"].Id, "s4-q1", now.AddDays(-3), 4,
            new bool?[] { true, null, null, null, null, null, null, null },
            null, null, 0, false, ct);

        // Seed Quiz 2 attempts (1-2 days ago)
        await SeedAttemptAsync(db, quiz2, quiz2QuestionKeys, 1.00m, questions, optionsByQ, topicsByQ,
            users["student@gmail.com"].Id, "s0-q2", now.AddDays(-2), 31,
            new bool?[] { false, false, false, false, false, true, true, true, false, false }, // 3/10 = 3.00
            null, null, 0, false, ct);

        await SeedAttemptAsync(db, quiz2, quiz2QuestionKeys, 1.00m, questions, optionsByQ, topicsByQ,
            users["student1@gmail.com"].Id, "s1-q2", now.AddDays(-2), 27,
            new bool?[] { true, true, true, true, true, true, true, true, true, true }, // 10/10 = 10.00
            null, null, 0, false, ct);

        var s2Quiz2Attempt = await SeedAttemptAsync(db, quiz2, quiz2QuestionKeys, 1.00m, questions, optionsByQ, topicsByQ,
            users["student2@gmail.com"].Id, "s2-q2", now.AddDays(-1), 22,
            new bool?[] { false, true, false, false, false, true, false, true, false, false }, // 3/10 = 3.00 + violations
            null, null, violationScore: 3, flagged: true, ct);

        var s3Quiz2Attempt = await SeedAttemptAsync(db, quiz2, quiz2QuestionKeys, 1.00m, questions, optionsByQ, topicsByQ,
            users["student3@gmail.com"].Id, "s3-q2", now.AddDays(-1), 35,
            new bool?[] { true, true, true, false, true, true, false, true, false, null }, // 6/9 auto + 1 NEEDS_MANUAL
            manualShortIndex: 9,
            manualText: "Vòng lặp ngoài chạy n lần và vòng lặp trong cũng chạy n lần nên tổng số phép toán tăng theo n bình phương.",
            violationScore: 0, flagged: false, ct);

        // Violation logs for student2 on Quiz 2 (sum active weight = 1 + 1 + 1 + 0 = 3)
        var violationSpecs = new (string Uid, string Type, int Weight, string Severity, int OffsetMin, string Details)[]
        {
            ("cs11-v1", "EXIT_FULLSCREEN", 1, "LOW", 4, """{"source":"fullscreenchange","count":1}"""),
            ("cs11-v2", "TAB_HIDDEN", 1, "LOW", 9, """{"visibilityState":"hidden","duration_ms":4800}"""),
            ("cs11-v3", "WINDOW_BLUR", 1, "LOW", 14, """{"duration_ms":5200}"""),
            ("cs11-v4", "CLIPBOARD_ATTEMPT", 0, "LOW", 18, """{"action":"copy_blocked"}""")
        };

        foreach (var v in violationSpecs)
        {
            if (!await db.ExamViolationLogs.AnyAsync(
                    e => e.AttemptId == s2Quiz2Attempt.Id && e.EventUid == v.Uid, ct))
            {
                db.ExamViolationLogs.Add(new ExamViolationLog
                {
                    AttemptId = s2Quiz2Attempt.Id,
                    StudentId = users["student2@gmail.com"].Id,
                    EventUid = v.Uid,
                    ViolationType = v.Type,
                    Weight = v.Weight,
                    Severity = v.Severity,
                    OccurredAt = s2Quiz2Attempt.StartedAt.AddMinutes(v.OffsetMin),
                    Details = v.Details,
                    Dismissed = false,
                    ReviewStatus = "ACTIVE"
                });
            }
        }
        await db.SaveChangesAsync(ct);

        // AI waiting job for student3 manual grading promotion
        var s3JobId = SeedGuid("aijob:s3-q2");
        if (!await db.AiAnalysisJobs.AnyAsync(j => j.Id == s3JobId, ct))
        {
            db.AiAnalysisJobs.Add(WithId(new AiAnalysisJob
            {
                StudentId = users["student3@gmail.com"].Id,
                ClassId = classId,
                AttemptId = s3Quiz2Attempt.Id,
                JobType = "PATH_RECOMMENDATION",
                Status = "WAITING_MANUAL_GRADING",
                Payload = """{"trigger":"quiz_submit"}""",
                CreatedAt = s3Quiz2Attempt.SubmittedAt ?? now,
                UpdatedAt = s3Quiz2Attempt.SubmittedAt ?? now
            }, s3JobId));
            await db.SaveChangesAsync(ct);
        }

        return (quiz1, quiz2);
    }

    private static async Task<QuizAttempt> SeedAttemptAsync(
        AppDbContext db,
        Quiz quiz,
        string[] questionKeys,
        decimal pointsPerQuestion,
        Dictionary<string, Question> questions,
        Dictionary<Guid, List<QuestionOption>> optionsByQ,
        Dictionary<Guid, List<QuestionTopic>> topicsByQ,
        Guid studentId,
        string attemptKey,
        DateTimeOffset submittedAt,
        int durationMinutes,
        bool?[] correctnessPattern,
        int? manualShortIndex,
        string? manualText,
        int violationScore,
        bool flagged,
        CancellationToken ct)
    {
        var existing = await db.QuizAttempts.SingleOrDefaultAsync(
            a => a.QuizId == quiz.Id && a.StudentId == studentId && a.AttemptNumber == 1, ct);
        if (existing is not null)
            return existing;

        var attemptId = SeedGuid($"attempt:{attemptKey}");
        var startedAt = submittedAt.AddMinutes(-durationMinutes);
        var deadlineAt = startedAt.AddMinutes(quiz.DurationMinutes ?? 15);
        if (deadlineAt <= startedAt)
            deadlineAt = startedAt.AddMinutes(15);

        decimal totalScore = 0m;
        var snapshots = new List<AttemptQuestionSnapshot>();
        var answers = new List<AttemptAnswer>();

        for (var i = 0; i < questionKeys.Length; i++)
        {
            var src = questions[questionKeys[i]];
            var opts = optionsByQ.TryGetValue(src.Id, out var oList) ? oList : [];
            var qTopics = topicsByQ.TryGetValue(src.Id, out var tList) ? tList : [];

            var snapId = SeedGuid($"snap:{attemptKey}:{i + 1}");
            var publicOptionsJson = JsonSerializer.Serialize(
                opts.Select(o => new { id = o.Id, label = o.Label, content = o.Content }), JsonOpts);
            var topicWeightsJson = JsonSerializer.Serialize(
                qTopics.Select(t => new { topic_id = t.TopicId, weight = t.Weight }), JsonOpts);

            snapshots.Add(new AttemptQuestionSnapshot
            {
                Id = snapId,
                AttemptId = attemptId,
                SourceQuestionId = src.Id,
                Position = i + 1,
                Type = src.Type,
                ContentSnapshot = src.Content,
                OptionsSnapshot = publicOptionsJson,
                MaxPoints = pointsPerQuestion,
                CorrectOptionIds = opts.Where(o => o.IsCorrect).Select(o => o.Id).ToArray(),
                AcceptedAnswers = src.AcceptedAnswers,
                GradingRubric = src.GradingRubric,
                Explanation = src.Explanation,
                TopicWeightsSnapshot = topicWeightsJson
            });

            if (manualShortIndex.HasValue && manualShortIndex.Value == i)
            {
                answers.Add(new AttemptAnswer
                {
                    Id = SeedGuid($"ans:{attemptKey}:{i + 1}"),
                    AttemptId = attemptId,
                    SnapshotId = snapId,
                    TextAnswer = manualText,
                    Status = "NEEDS_MANUAL",
                    ClientSeq = i + 1,
                    AwardedPoints = null,
                    IsCorrect = null,
                    UpdatedAt = submittedAt
                });
                continue;
            }

            var isCorrectFlag = correctnessPattern[i];
            if (isCorrectFlag is null)
            {
                // Left unanswered (for student4 insufficient data demo)
                answers.Add(new AttemptAnswer
                {
                    Id = SeedGuid($"ans:{attemptKey}:{i + 1}"),
                    AttemptId = attemptId,
                    SnapshotId = snapId,
                    Status = "GRADED",
                    ClientSeq = i + 1,
                    AwardedPoints = 0m,
                    IsCorrect = false,
                    GradedAt = submittedAt,
                    UpdatedAt = submittedAt
                });
                continue;
            }

            var isRight = isCorrectFlag.Value;
            var pts = isRight ? pointsPerQuestion : 0m;
            totalScore += pts;

            Guid[]? selectedIds = null;
            string? textAns = null;

            if (src.Type is "SINGLE" or "MULTI")
            {
                if (isRight)
                {
                    selectedIds = opts.Where(o => o.IsCorrect).Select(o => o.Id).ToArray();
                }
                else
                {
                    var wrong = opts.FirstOrDefault(o => !o.IsCorrect);
                    selectedIds = wrong is not null ? [wrong.Id] : [];
                }
            }
            else if (src.Type == "SHORT")
            {
                if (isRight && !string.IsNullOrWhiteSpace(src.AcceptedAnswers))
                {
                    var accepted = JsonSerializer.Deserialize<List<string>>(src.AcceptedAnswers) ?? [];
                    textAns = accepted.FirstOrDefault() ?? "";
                }
                else
                {
                    textAns = "Chưa nhớ rõ cú pháp";
                }
            }

            answers.Add(new AttemptAnswer
            {
                Id = SeedGuid($"ans:{attemptKey}:{i + 1}"),
                AttemptId = attemptId,
                SnapshotId = snapId,
                SelectedOptionIds = selectedIds,
                TextAnswer = textAns,
                Status = "GRADED",
                ClientSeq = i + 1,
                AwardedPoints = pts,
                IsCorrect = isRight,
                GradedAt = submittedAt,
                UpdatedAt = submittedAt
            });
        }

        var attempt = WithId(new QuizAttempt
        {
            QuizId = quiz.Id,
            StudentId = studentId,
            AttemptNumber = 1,
            AttemptMode = "GRADED",
            Seed = Convert.ToHexString(SHA256.HashData(attemptId.ToByteArray())).ToLowerInvariant(),
            LastHeartbeatAt = submittedAt,
            Status = "SUBMITTED",
            SubmitReason = "MANUAL",
            StartedAt = startedAt,
            DeadlineAt = deadlineAt,
            SubmittedAt = submittedAt,
            FinalScore = Math.Round(totalScore, 2),
            MaxScore = quiz.MaxScore,
            ViolationScore = violationScore,
            Flagged = flagged,
            Decision = "VALID",
            NeedsManualGrading = manualShortIndex.HasValue,
            CreatedAt = startedAt,
            UpdatedAt = submittedAt
        }, attemptId);

        db.QuizAttempts.Add(attempt);
        db.AttemptQuestionSnapshots.AddRange(snapshots);
        db.AttemptAnswers.AddRange(answers);
        await db.SaveChangesAsync(ct);

        return attempt;
    }

    private static async Task SeedAttemptAsync(
        AppDbContext db,
        Quiz quiz,
        string[] questionKeys,
        decimal pointsPerQuestion,
        Dictionary<string, Question> questions,
        Dictionary<Guid, List<QuestionOption>> optionsByQ,
        Dictionary<Guid, List<QuestionTopic>> topicsByQ,
        Guid studentId,
        string attemptKey,
        DateTimeOffset submittedAt,
        int durationMinutes,
        bool[] correctnessPattern,
        int? manualShortIndex,
        string? manualText,
        int violationScore,
        bool flagged,
        CancellationToken ct)
    {
        await SeedAttemptAsync(
            db, quiz, questionKeys, pointsPerQuestion, questions, optionsByQ, topicsByQ,
            studentId, attemptKey, submittedAt, durationMinutes,
            correctnessPattern.Select(b => (bool?)b).ToArray(),
            manualShortIndex, manualText, violationScore, flagged, ct);
    }

    private static async Task SeedMasteryAndLearningPathsAsync(
        AppDbContext db,
        Guid classId,
        Guid teacherId,
        Guid adminId,
        Dictionary<string, Topic> topics,
        Dictionary<string, Material> materials,
        Guid quiz1Id,
        Guid quiz2Id,
        Dictionary<string, User> users,
        DateTimeOffset now,
        CancellationToken ct)
    {
        var masterySeeds = new MasterySeed[]
        {
            // student@gmail.com (Trần Gia Huy): Root Knowledge Gap at CS11-DB-KEY -> downstream SQL
            new("student@gmail.com", "cs11-os", 0.6800m, 0.6200m, 0.0600m, 0, 0.7600m, 3, 2, 14),
            new("student@gmail.com", "cs11-net", 0.7400m, 0.6800m, 0.0600m, 0, 0.7000m, 2, 2, 14),
            new("student@gmail.com", "cs11-db-concept", 0.6400m, 0.5800m, 0.0600m, 0, 0.7400m, 3, 2, 14),
            new("student@gmail.com", "cs11-db-key", 0.2800m, 0.3600m, -0.0800m, 0, 0.8200m, 5, 1, 2),
            new("student@gmail.com", "cs11-sql-basic", 0.4200m, 0.4800m, -0.0600m, 0, 0.6600m, 3, 1, 2),
            new("student@gmail.com", "cs11-sql-join", 0.3100m, 0.4000m, -0.0900m, 0, 0.6800m, 3, 0, 2),
            new("student@gmail.com", "cs11-array", 0.7600m, 0.6400m, 0.1200m, 0, 0.6400m, 2, 2, 2),
            new("student@gmail.com", "cs11-search-sort", 0.5800m, 0.5500m, 0.0300m, 0, 0.6000m, 2, 1, 2),
            new("student@gmail.com", "cs11-complexity", 0.4400m, 0.5000m, -0.0600m, 0, 0.5200m, 2, 0, 2),

            // student1@gmail.com (Lê Thị Bảo Ngọc): STRONG & MAINTENANCE across all child topics
            new("student1@gmail.com", "cs11-os", 0.9200m, 0.8800m, 0.0400m, 3, 0.8600m, 3, 3, 14),
            new("student1@gmail.com", "cs11-logic", 0.8800m, 0.8400m, 0.0400m, 2, 0.8000m, 2, 2, 10),
            new("student1@gmail.com", "cs11-net", 0.9400m, 0.9000m, 0.0400m, 3, 0.8200m, 2, 2, 14),
            new("student1@gmail.com", "cs11-db-concept", 0.9100m, 0.8600m, 0.0500m, 3, 0.8500m, 3, 3, 14),
            new("student1@gmail.com", "cs11-db-key", 0.9500m, 0.9000m, 0.0500m, 3, 0.8800m, 5, 5, 2),
            new("student1@gmail.com", "cs11-sql-basic", 0.9100m, 0.8500m, 0.0600m, 2, 0.8200m, 3, 3, 2),
            new("student1@gmail.com", "cs11-sql-join", 0.8700m, 0.8200m, 0.0500m, 2, 0.7800m, 3, 3, 2),
            new("student1@gmail.com", "cs11-array", 0.9300m, 0.8700m, 0.0600m, 3, 0.8400m, 3, 3, 2),
            new("student1@gmail.com", "cs11-search-sort", 0.8900m, 0.8300m, 0.0600m, 2, 0.8000m, 3, 3, 2),
            new("student1@gmail.com", "cs11-complexity", 0.8400m, 0.8100m, 0.0300m, 2, 0.7600m, 2, 2, 2),

            // student2@gmail.com (Phạm Quốc Khánh): BKT Forget / negative trend
            new("student2@gmail.com", "cs11-os", 0.6100m, 0.8300m, -0.2200m, 0, 0.7400m, 3, 2, 14),
            new("student2@gmail.com", "cs11-net", 0.6400m, 0.8200m, -0.1800m, 0, 0.6800m, 2, 1, 14),
            new("student2@gmail.com", "cs11-db-concept", 0.5900m, 0.8000m, -0.2100m, 0, 0.7200m, 3, 2, 14),
            new("student2@gmail.com", "cs11-db-key", 0.4100m, 0.6800m, -0.2700m, 0, 0.7600m, 5, 2, 1),
            new("student2@gmail.com", "cs11-sql-basic", 0.4600m, 0.6400m, -0.1800m, 0, 0.6500m, 3, 1, 1),
            new("student2@gmail.com", "cs11-sql-join", 0.3400m, 0.5900m, -0.2500m, 0, 0.6600m, 3, 0, 1),
            new("student2@gmail.com", "cs11-array", 0.5300m, 0.6900m, -0.1600m, 0, 0.6200m, 2, 1, 1),
            new("student2@gmail.com", "cs11-search-sort", 0.4300m, 0.6200m, -0.1900m, 0, 0.6400m, 3, 1, 1),
            new("student2@gmail.com", "cs11-complexity", 0.3800m, 0.5500m, -0.1700m, 0, 0.5800m, 2, 0, 1),

            // student3@gmail.com (Vũ Minh Anh): SHAKY & improving
            new("student3@gmail.com", "cs11-os", 0.6600m, 0.5400m, 0.1200m, 0, 0.7200m, 3, 2, 14),
            new("student3@gmail.com", "cs11-db-concept", 0.6400m, 0.5600m, 0.0800m, 0, 0.6800m, 3, 2, 14),
            new("student3@gmail.com", "cs11-db-key", 0.5600m, 0.4400m, 0.1200m, 0, 0.7000m, 4, 2, 1),
            new("student3@gmail.com", "cs11-sql-basic", 0.6800m, 0.5200m, 0.1600m, 0, 0.6600m, 3, 2, 1),
            new("student3@gmail.com", "cs11-sql-join", 0.5800m, 0.4800m, 0.1000m, 0, 0.6400m, 2, 1, 1),
            new("student3@gmail.com", "cs11-array", 0.7200m, 0.5800m, 0.1400m, 0, 0.6600m, 2, 1, 1),
            new("student3@gmail.com", "cs11-search-sort", 0.6300m, 0.5300m, 0.1000m, 0, 0.6200m, 2, 1, 1),

            // student4@gmail.com (Đỗ Hoàng Nam): INSUFFICIENT_DATA (confidence < 0.30)
            new("student4@gmail.com", "cs11-os", 0.6200m, null, 0.0000m, 0, 0.2200m, 1, 1, 3)
        };

        foreach (var ms in masterySeeds)
        {
            var studentId = users[ms.StudentEmail].Id;
            var topicId = topics[ms.TopicSlug].Id;
            if (!await db.StudentTopicMasteries.AnyAsync(
                    m => m.StudentId == studentId && m.ClassId == classId && m.TopicId == topicId, ct))
            {
                db.StudentTopicMasteries.Add(new StudentTopicMastery
                {
                    Id = SeedGuid($"mastery:{ms.StudentEmail}:{ms.TopicSlug}"),
                    StudentId = studentId,
                    ClassId = classId,
                    TopicId = topicId,
                    MasteryScore = ms.MasteryScore,
                    PreviousMasteryScore = ms.PreviousMasteryScore,
                    Trend = ms.Trend,
                    ConsecutiveStrongCount = ms.ConsecutiveStrongCount,
                    ConfidenceLevel = ms.ConfidenceLevel,
                    TotalAttempts = ms.TotalAttempts,
                    CorrectCount = ms.CorrectCount,
                    LastAssessedAt = now.AddDays(-ms.DaysAgo),
                    UpdatedAt = now.AddDays(-ms.DaysAgo)
                });
            }
        }
        await db.SaveChangesAsync(ct);

        // Sync class_topic_stats consistently from student_topic_mastery
        var allMasteries = await db.StudentTopicMasteries.AsNoTracking()
            .Where(m => m.ClassId == classId)
            .ToListAsync(ct);

        foreach (var group in allMasteries.GroupBy(m => m.TopicId))
        {
            if (await db.ClassTopicStats.AnyAsync(s => s.ClassId == classId && s.TopicId == group.Key, ct))
                continue;

            var scores = group.Select(g => g.MasteryScore).OrderBy(x => x).ToList();
            var median = scores.Count % 2 == 1
                ? scores[scores.Count / 2]
                : Math.Round((scores[scores.Count / 2 - 1] + scores[scores.Count / 2]) / 2m, 4);

            db.ClassTopicStats.Add(new ClassTopicStat
            {
                Id = SeedGuid($"stat:{classId}:{group.Key}"),
                ClassId = classId,
                TopicId = group.Key,
                StudentCount = scores.Count,
                AvgMastery = Math.Round(scores.Average(), 4),
                MedianMastery = median,
                WeakStudentCount = scores.Count(s => s < 0.50m),
                ComputedAt = now
            });
        }
        await db.SaveChangesAsync(ct);

        // AI Jobs + Learning Paths
        var s0Id = users["student@gmail.com"].Id;
        var s0JobId = SeedGuid("aijob:s0-draft");
        if (!await db.AiAnalysisJobs.AnyAsync(j => j.Id == s0JobId, ct))
        {
            db.AiAnalysisJobs.Add(WithId(new AiAnalysisJob
            {
                StudentId = s0Id,
                ClassId = classId,
                JobType = "PATH_RECOMMENDATION",
                Status = "DONE",
                Payload = """{"trigger":"quiz_submit"}""",
                ResultSummary = """{"source":"AI","dag_validation_status":"VALID","root_gaps_count":1,"items_count":3}""",
                CompletedAt = now.AddDays(-2),
                CreatedAt = now.AddDays(-2),
                UpdatedAt = now.AddDays(-2)
            }, s0JobId));
            await db.SaveChangesAsync(ct);
        }

        var s0LpId = SeedGuid("lp:s0-draft");
        if (!await db.LearningPaths.AnyAsync(lp => lp.Id == s0LpId, ct))
        {
            var snapshot = JsonSerializer.Serialize(new Dictionary<string, decimal>
            {
                [topics["cs11-os"].Id.ToString()] = 0.6800m,
                [topics["cs11-net"].Id.ToString()] = 0.7400m,
                [topics["cs11-db-concept"].Id.ToString()] = 0.6400m,
                [topics["cs11-db-key"].Id.ToString()] = 0.2800m,
                [topics["cs11-sql-basic"].Id.ToString()] = 0.4200m,
                [topics["cs11-sql-join"].Id.ToString()] = 0.3100m,
                [topics["cs11-array"].Id.ToString()] = 0.7600m,
                [topics["cs11-search-sort"].Id.ToString()] = 0.5800m,
                [topics["cs11-complexity"].Id.ToString()] = 0.4400m
            });

            db.LearningPaths.Add(WithId(new LearningPathEntity
            {
                StudentId = s0Id,
                ClassId = classId,
                GeneratedByJobId = s0JobId,
                Title = "Lộ trình khắc phục lỗ hổng CSDL quan hệ (SQL)",
                GoalSummary = "Phát hiện lỗ hổng kiến thức gốc ở chủ đề Bảng, Khóa chính và Khóa ngoại (28%), kéo theo chưa vững các truy vấn SELECT/WHERE và JOIN/GROUP BY. Cần ôn theo thứ tự kiến thức nền tảng trước – nâng cao sau.",
                Status = "DRAFT",
                Source = "AI",
                MasterySnapshot = snapshot,
                Fingerprint = "cs11-demo-s0-root-gap-db-key",
                RowVersion = 1,
                CreatedAt = now.AddDays(-2),
                UpdatedAt = now.AddDays(-2)
            }, s0LpId));

            db.LearningPathItems.AddRange(
                WithId(new LearningPathItem
                {
                    LearningPathId = s0LpId,
                    TopicId = topics["cs11-db-key"].Id,
                    TargetMaterialId = materials["mat-2"].Id,
                    TargetQuizId = quiz1Id,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 1,
                    Reason = "Bổ sung kiến thức gốc: Phân biệt khóa chính, khóa ngoại và ràng buộc toàn vẹn tham chiếu trước khi viết truy vấn.",
                    Status = "TODO"
                }, SeedGuid("lpi:s0:1")),
                WithId(new LearningPathItem
                {
                    LearningPathId = s0LpId,
                    TopicId = topics["cs11-sql-basic"].Id,
                    TargetMaterialId = materials["mat-3"].Id,
                    TargetQuizId = quiz2Id,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 2,
                    Reason = "Củng cố câu lệnh SELECT, WHERE, ORDER BY sau khi đã nắm chắc khóa chính và khóa ngoại.",
                    Status = "TODO"
                }, SeedGuid("lpi:s0:2")),
                WithId(new LearningPathItem
                {
                    LearningPathId = s0LpId,
                    TopicId = topics["cs11-sql-join"].Id,
                    TargetMaterialId = materials["mat-4"].Id,
                    TargetQuizId = quiz2Id,
                    ItemType = "PRACTICE_QUIZ",
                    PriorityOrder = 3,
                    Reason = "Thực hành kết nối nhiều bảng (INNER JOIN, LEFT JOIN) và gom nhóm dữ liệu với GROUP BY / HAVING.",
                    Status = "TODO"
                }, SeedGuid("lpi:s0:3"))
            );
            await db.SaveChangesAsync(ct);
        }

        // student2 PUBLISHED learning path
        var s2Id = users["student2@gmail.com"].Id;
        var s2JobId = SeedGuid("aijob:s2-pub");
        if (!await db.AiAnalysisJobs.AnyAsync(j => j.Id == s2JobId, ct))
        {
            db.AiAnalysisJobs.Add(WithId(new AiAnalysisJob
            {
                StudentId = s2Id,
                ClassId = classId,
                JobType = "PATH_RECOMMENDATION",
                Status = "DONE",
                Payload = """{"trigger":"quiz_submit"}""",
                ResultSummary = """{"source":"AI","dag_validation_status":"VALID","root_gaps_count":2,"items_count":3}""",
                CompletedAt = now.AddHours(-12),
                CreatedAt = now.AddHours(-12),
                UpdatedAt = now.AddHours(-12)
            }, s2JobId));
            await db.SaveChangesAsync(ct);
        }

        var s2LpId = SeedGuid("lp:s2-pub");
        var s2HasPublished = await db.LearningPaths.AnyAsync(
            lp => lp.StudentId == s2Id && lp.ClassId == classId && lp.Status == "PUBLISHED", ct);
        if (!s2HasPublished && !await db.LearningPaths.AnyAsync(lp => lp.Id == s2LpId, ct))
        {
            db.LearningPaths.Add(WithId(new LearningPathEntity
            {
                StudentId = s2Id,
                ClassId = classId,
                GeneratedByJobId = s2JobId,
                Title = "Lộ trình ôn tập phục hồi kiến thức SQL & Thuật toán",
                GoalSummary = "Mức độ nắm vững có dấu hiệu giảm sút (-18% đến -27%) ở phần Khóa ngoại, SQL JOIN và Độ phức tạp thuật toán. Tập trung ôn lại học liệu và luyện tập ngắn.",
                Status = "PUBLISHED",
                Source = "AI",
                Fingerprint = "cs11-demo-s2-forget-recovery",
                PublishedAt = now.AddHours(-6),
                RowVersion = 1,
                CreatedAt = now.AddHours(-12),
                UpdatedAt = now.AddHours(-6)
            }, s2LpId));

            db.LearningPathItems.AddRange(
                WithId(new LearningPathItem
                {
                    LearningPathId = s2LpId,
                    TopicId = topics["cs11-db-key"].Id,
                    TargetMaterialId = materials["mat-2"].Id,
                    TargetQuizId = quiz2Id,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 1,
                    Reason = "Ôn lại quy tắc khóa chính và khóa ngoại để tránh sai khi nối bảng.",
                    Status = "COMPLETED",
                    CompletedAt = now.AddHours(-2)
                }, SeedGuid("lpi:s2:1")),
                WithId(new LearningPathItem
                {
                    LearningPathId = s2LpId,
                    TopicId = topics["cs11-sql-join"].Id,
                    TargetMaterialId = materials["mat-4"].Id,
                    TargetQuizId = quiz2Id,
                    ItemType = "REVIEW_MATERIAL",
                    PriorityOrder = 2,
                    Reason = "Xem lại cách dùng INNER JOIN, LEFT JOIN và điều kiện HAVING sau GROUP BY.",
                    Status = "IN_PROGRESS"
                }, SeedGuid("lpi:s2:2")),
                WithId(new LearningPathItem
                {
                    LearningPathId = s2LpId,
                    TopicId = topics["cs11-complexity"].Id,
                    TargetMaterialId = materials["mat-6"].Id,
                    TargetQuizId = quiz2Id,
                    ItemType = "PRACTICE_QUIZ",
                    PriorityOrder = 3,
                    Reason = "Củng cố cách ước lượng độ phức tạp Big-O cho vòng lặp và đệ quy.",
                    Status = "TODO"
                }, SeedGuid("lpi:s2:3"))
            );
            await db.SaveChangesAsync(ct);
        }

        // Notifications
        var notifSpecs = new (string Key, Guid UserId, string Type, string Title, string Body, bool IsRead, int HoursAgo)[]
        {
            ("n1", teacherId, "CLASS_JOIN_PENDING", "Học sinh mới xin tham gia lớp", "Ngô Thảo Vy (student5@gmail.com) đang chờ duyệt vào lớp Tin học 11A1 - Học kỳ I.", false, 4),
            ("n2", teacherId, "EXAM_VIOLATION_FLAGGED", "Cảnh báo giám sát bài thi", "Phạm Quốc Khánh đạt điểm vi phạm 3/5 trong bài Kiểm tra giữa kỳ I: Truy vấn SQL & Thuật toán.", false, 20),
            ("n3", teacherId, "MANUAL_GRADING_REQUIRED", "Có câu trả lời ngắn chờ chấm tay", "Vũ Minh Anh có 1 câu tự luận ngắn cần giáo viên chấm trong bài Kiểm tra giữa kỳ I.", false, 21),
            ("n4", teacherId, "LEARNING_PATH_DRAFT", "Lộ trình AI mới chờ duyệt", "Hệ thống AI đã tạo bản nháp lộ trình khắc phục lỗ hổng CSDL cho Trần Gia Huy.", false, 36),
            ("n5", s0Id, "QUIZ_PUBLISHED", "Đề kiểm tra giữa kỳ I đang mở", "Bài Kiểm tra giữa kỳ I: Truy vấn SQL & Thuật toán đang mở đến hết tuần sau.", false, 48),
            ("n6", s2Id, "LEARNING_PATH_PUBLISHED", "Lộ trình học tập mới đã được duyệt", "Thầy Nguyễn Minh Tuấn đã xuất bản lộ trình ôn tập phục hồi kiến thức cho bạn.", false, 6)
        };

        foreach (var n in notifSpecs)
        {
            var nId = SeedGuid($"notif:{n.Key}");
            if (!await db.Notifications.AnyAsync(x => x.Id == nId, ct))
            {
                db.Notifications.Add(WithId(new Notification
                {
                    UserId = n.UserId,
                    Type = n.Type,
                    Title = n.Title,
                    Body = n.Body,
                    Payload = JsonSerializer.Serialize(new { classId }),
                    IsRead = n.IsRead,
                    CreatedAt = now.AddHours(-n.HoursAgo),
                    UpdatedAt = now.AddHours(-n.HoursAgo)
                }, nId));
            }
        }
        await db.SaveChangesAsync(ct);

        // Audit Logs (idempotent by (Action, TargetType, TargetId))
        var auditSpecs = new (Guid ActorId, string Action, string TargetType, string TargetId, string Meta, int DaysAgo)[]
        {
            (teacherId, "CLASS_CREATED", "CLASS", classId.ToString(), """{"joinCode":"TIN11A1K","subject":"CS"}""", 30),
            (teacherId, "QUIZ_CLOSED", "QUIZ", quiz1Id.ToString(), """{"title":"Kiểm tra 15 phút: Hệ điều hành & Nền tảng CSDL"}""", 14),
            (teacherId, "MANUAL_GRADE_SAVED", "SUBMISSION", SeedGuid("sub:a1:student@gmail.com").ToString(), """{"assignment":"Bài tập 1","score":2.0}""", 7),
            (teacherId, "QUIZ_PUBLISHED", "QUIZ", quiz2Id.ToString(), """{"title":"Kiểm tra giữa kỳ I: Truy vấn SQL & Thuật toán"}""", 3),
            (teacherId, "LEARNING_PATH_PUBLISHED", "LEARNING_PATH", s2LpId.ToString(), """{"student":"student2@gmail.com"}""", 1),
            (adminId, "USER_LOGIN", "USER", adminId.ToString(), """{"mode":"demo_seed"}""", 1)
        };

        foreach (var a in auditSpecs)
        {
            if (!await db.AuditLogs.AnyAsync(
                    x => x.Action == a.Action && x.TargetType == a.TargetType && x.TargetId == a.TargetId, ct))
            {
                db.AuditLogs.Add(new AuditLog
                {
                    ActorUserId = a.ActorId,
                    Action = a.Action,
                    TargetType = a.TargetType,
                    TargetId = a.TargetId,
                    Metadata = a.Meta,
                    CreatedAt = now.AddDays(-a.DaysAgo)
                });
            }
        }
        await db.SaveChangesAsync(ct);
    }

    private static QuestionSeed[] GetQuestionSeeds() =>
    [
        // ============================================================
        // CS11-OS (4 câu: 3 SINGLE, 1 MULTI)
        // ============================================================
        new(
            "cs11-q01", "cs11-os", "SINGLE", 1, true,
            "Chức năng nào sau đây KHÔNG thuộc nhiệm vụ chính của hệ điều hành?",
            "Hệ điều hành quản lý tiến trình, bộ nhớ, thiết bị ngoại vi và tệp tin; việc biên dịch mã nguồn C++/Python do trình biên dịch hoặc thông dịch đảm nhận.",
            [
                ("A", "Quản lý tiến trình và phân phối thời gian CPU", false, "CONFUSE_PROCESS_MGMT"),
                ("B", "Quản lý bộ nhớ trong và hệ thống tệp tin", false, "CONFUSE_MEMORY_MGMT"),
                ("C", "Biên dịch mã nguồn chương trình ứng dụng thành mã máy", true, null),
                ("D", "Điều phối hoạt động của các thiết bị vào/ra", false, "CONFUSE_IO_MGMT")
            ],
            null, null),
        new(
            "cs11-q02", "cs11-os", "SINGLE", 2, true,
            "Hệ điều hành nào sau đây có mã nguồn mở, thường được dùng phổ biến trên máy chủ và môi trường phát triển phần mềm?",
            "Linux (như Ubuntu, Fedora, Debian) là hệ điều hành mã nguồn mở theo giấy phép GPL.",
            [
                ("A", "Microsoft Windows 11", false, "CONFUSE_PROPRIETARY_OS"),
                ("B", "Linux (ví dụ: Ubuntu)", true, null),
                ("C", "macOS Sonoma", false, "CONFUSE_PROPRIETARY_OS"),
                ("D", "iPadOS", false, "CONFUSE_MOBILE_OS")
            ],
            null, null),
        new(
            "cs11-q03", "cs11-os", "SINGLE", 3, false,
            "Trong hệ điều hành đa nhiệm, cơ chế nào cho phép nhiều tiến trình cùng chia sẻ một lõi CPU luân phiên nhau?",
            "Lập lịch CPU (CPU Scheduling) phân chia lát thời gian (time slice) giúp các tiến trình luân phiên thực thi.",
            [
                ("A", "Phân mảnh ổ đĩa (Defragmentation)", false, "CONFUSE_DISK_UTILITY"),
                ("B", "Lập lịch CPU theo lát thời gian (Time-sharing / CPU Scheduling)", true, null),
                ("C", "Nén tệp tin (File Compression)", false, "CONFUSE_ARCHIVE"),
                ("D", "Định dạng phân vùng (Disk Formatting)", false, "CONFUSE_DISK_UTILITY")
            ],
            null, null),
        new(
            "cs11-q04", "cs11-os", "MULTI", 2, true,
            "Chọn các đặc điểm đúng về phần mềm nguồn mở (Open Source Software):",
            "Phần mềm nguồn mở cho phép xem, sửa đổi và phân phối lại mã nguồn theo giấy phép đi kèm (như GPL, MIT); không nhất thiết mọi phần mềm miễn phí đều là nguồn mở.",
            [
                ("A", "Người dùng được quyền xem và nghiên cứu mã nguồn", true, null),
                ("B", "Được phép sửa đổi và cải tiến mã nguồn theo quy định của giấy phép", true, null),
                ("C", "Mọi phần mềm miễn phí (Freeware) đều chắc chắn là phần mềm nguồn mở", false, "CONFUSE_FREEWARE_OSS"),
                ("D", "Không thể sử dụng cho mục đích thương mại dưới bất kỳ hình thức nào", false, "MISUNDERSTAND_OSS_LICENSE")
            ],
            null, null),

        // ============================================================
        // CS11-LOGIC (3 câu: 3 SINGLE)
        // ============================================================
        new(
            "cs11-q05", "cs11-logic", "SINGLE", 1, true,
            "Đầu ra của cổng logic AND có giá trị 1 khi nào?",
            "Cổng AND chỉ cho đầu ra bằng 1 khi tất cả các đầu vào đều bằng 1.",
            [
                ("A", "Khi ít nhất một đầu vào bằng 1", false, "CONFUSE_AND_WITH_OR"),
                ("B", "Khi tất cả các đầu vào đều bằng 1", true, null),
                ("C", "Khi hai đầu vào có giá trị khác nhau", false, "CONFUSE_AND_WITH_XOR"),
                ("D", "Khi tất cả các đầu vào đều bằng 0", false, "CONFUSE_AND_WITH_NOR")
            ],
            null, null),
        new(
            "cs11-q06", "cs11-logic", "SINGLE", 2, true,
            "Với hai đầu vào A = 1 và B = 1, giá trị đầu ra của cổng XOR là bao nhiêu?",
            "Cổng XOR cho đầu ra bằng 1 khi hai đầu vào khác nhau, và bằng 0 khi hai đầu vào giống nhau (1 XOR 1 = 0).",
            [
                ("A", "0", true, null),
                ("B", "1", false, "CONFUSE_XOR_WITH_OR"),
                ("C", "2", false, "CONFUSE_BINARY_WITH_DECIMAL"),
                ("D", "Không xác định", false, "MISUNDERSTAND_GATE")
            ],
            null, null),
        new(
            "cs11-q07", "cs11-logic", "SINGLE", 3, false,
            "Bộ phận nào trong CPU trực tiếp thực hiện các phép toán số học và phép toán logic?",
            "ALU (Arithmetic Logic Unit) thực hiện các phép cộng, trừ, so sánh và logic nhị phân.",
            [
                ("A", "CU (Control Unit — Khối điều khiển)", false, "CONFUSE_CU_WITH_ALU"),
                ("B", "ALU (Arithmetic Logic Unit — Khối số học và logic)", true, null),
                ("C", "Bộ nhớ đệm L1 Cache", false, "CONFUSE_CACHE_WITH_ALU"),
                ("D", "Bus địa chỉ (Address Bus)", false, "CONFUSE_BUS_WITH_ALU")
            ],
            null, null),

        // ============================================================
        // CS11-NET (3 câu: 2 SINGLE, 1 MULTI)
        // ============================================================
        new(
            "cs11-q08", "cs11-net", "SINGLE", 1, true,
            "Khi sử dụng dịch vụ lưu trữ đám mây (như Google Drive, OneDrive), quyền chia sẻ nào cho phép người nhận xem và tải tệp nhưng KHÔNG được sửa đổi nội dung gốc?",
            "Quyền Chỉ xem (Viewer) bảo vệ tệp gốc khỏi bị chỉnh sửa ngoài ý muốn.",
            [
                ("A", "Người chỉnh sửa (Editor)", false, "CONFUSE_VIEW_EDIT"),
                ("B", "Người xem (Viewer)", true, null),
                ("C", "Chủ sở hữu (Owner)", false, "CONFUSE_OWNER"),
                ("D", "Quản trị viên miền", false, "CONFUSE_ADMIN")
            ],
            null, null),
        new(
            "cs11-q09", "cs11-net", "SINGLE", 2, true,
            "Trong Google Tìm kiếm, toán tử nào dùng để tìm kiếm chính xác cả cụm từ \"Tin học 11\"?",
            "Đặt cụm từ trong dấu ngoặc kép (\"...\") giúp máy tìm kiếm khớp đúng thứ tự các từ.",
            [
                ("A", "Đặt cụm từ trong dấu ngoặc đơn: (Tin học 11)", false, "WRONG_SEARCH_OPERATOR"),
                ("B", "Đặt cụm từ trong dấu ngoặc kép: \"Tin học 11\"", true, null),
                ("C", "Thêm dấu # ở đầu: #Tin học 11", false, "CONFUSE_HASHTAG"),
                ("D", "Thêm từ khóa filetype: ở đầu", false, "CONFUSE_FILETYPE")
            ],
            null, null),
        new(
            "cs11-q10", "cs11-net", "MULTI", 2, false,
            "Những biện pháp nào giúp bảo vệ tài khoản trực tuyến an toàn trước nguy cơ lừa đảo (Phishing)?",
            "Bật xác thực hai yếu tố (2FA), kiểm tra kỹ tên miền URL trước khi đăng nhập và không cung cấp mã OTP cho người lạ là các biện pháp phòng chống hiệu quả.",
            [
                ("A", "Bật xác thực hai yếu tố (2FA)", true, null),
                ("B", "Kiểm tra kỹ địa chỉ tên miền trang web trước khi nhập mật khẩu", true, null),
                ("C", "Đặt chung một mật khẩu đơn giản cho mọi tài khoản để dễ nhớ", false, "WEAK_PASSWORD_HABIT"),
                ("D", "Không chia sẻ mã OTP hoặc liên kết khôi phục tài khoản cho bất kỳ ai", true, null)
            ],
            null, null),

        // ============================================================
        // CS11-DB-CONCEPT (3 câu: 3 SINGLE)
        // ============================================================
        new(
            "cs11-q11", "cs11-db-concept", "SINGLE", 1, true,
            "Hệ quản trị cơ sở dữ liệu (DBMS) là gì?",
            "DBMS là phần mềm cung cấp môi trường tạo lập, lưu trữ, cập nhật, truy xuất và bảo mật cơ sở dữ liệu.",
            [
                ("A", "Tập hợp các tệp văn bản thô lưu trên máy tính cá nhân", false, "CONFUSE_FILE_WITH_DBMS"),
                ("B", "Phần mềm dùng để tạo lập, cập nhật và khai thác cơ sở dữ liệu", true, null),
                ("C", "Thiết bị phần cứng chuyên dùng để sao lưu dữ liệu", false, "CONFUSE_HARDWARE_DBMS"),
                ("D", "Một giao thức truyền tải tệp trên mạng Internet", false, "CONFUSE_PROTOCOL_DBMS")
            ],
            null, null),
        new(
            "cs11-q12", "cs11-db-concept", "SINGLE", 2, true,
            "Ưu điểm nổi bật của việc tổ chức dữ liệu theo mô hình Cơ sở dữ liệu quan hệ so với lưu trữ rời rạc bằng tệp bảng tính là gì?",
            "CSDL quan hệ giúp giảm dư thừa dữ liệu, đảm bảo tính nhất quán và kiểm soát truy cập đồng thời.",
            [
                ("A", "Hạn chế dư thừa dữ liệu và đảm bảo tính nhất quán thông tin", true, null),
                ("B", "Không cần định nghĩa kiểu dữ liệu cho các cột", false, "MISUNDERSTAND_SCHEMA"),
                ("C", "Luôn không cần kết nối hay quan hệ giữa các bảng", false, "MISUNDERSTAND_RELATIONAL"),
                ("D", "Chỉ cho phép một người đọc dữ liệu tại một thời điểm", false, "MISUNDERSTAND_CONCURRENCY")
            ],
            null, null),
        new(
            "cs11-q13", "cs11-db-concept", "SINGLE", 3, false,
            "Trong mô hình CSDL quan hệ, mỗi hàng (bản ghi) trong bảng được gọi là gì?",
            "Mỗi hàng tương ứng với một bản ghi (record/tuple) biểu diễn thông tin của một đối tượng cụ thể.",
            [
                ("A", "Thuộc tính (Attribute)", false, "CONFUSE_ROW_WITH_COL"),
                ("B", "Bản ghi / Bộ (Record / Tuple)", true, null),
                ("C", "Miền giá trị (Domain)", false, "CONFUSE_DOMAIN"),
                ("D", "Lược đồ quan hệ (Schema)", false, "CONFUSE_SCHEMA")
            ],
            null, null),

        // ============================================================
        // CS11-DB-KEY (4 câu: 3 SINGLE, 1 MULTI)
        // ============================================================
        new(
            "cs11-q14", "cs11-db-key", "SINGLE", 1, true,
            "Vai trò chính của Khóa chính (Primary Key) trong một bảng dữ liệu là gì?",
            "Khóa chính dùng để xác định duy nhất mỗi bản ghi trong bảng, không trùng lặp và không nhận giá trị NULL.",
            [
                ("A", "Xác định duy nhất mỗi bản ghi trong bảng", true, null),
                ("B", "Sắp xếp dữ liệu theo thứ tự bảng chữ cái", false, "CONFUSE_PK_WITH_ORDER"),
                ("C", "Cho phép lưu nhiều giá trị giống nhau để tiện tra cứu", false, "MISUNDERSTAND_PK_UNIQUE"),
                ("D", "Tự động mã hóa toàn bộ bảng dữ liệu", false, "CONFUSE_PK_SECURITY")
            ],
            null, null),
        new(
            "cs11-q15", "cs11-db-key", "SINGLE", 2, true,
            "Khóa ngoại (Foreign Key) dùng để làm gì trong CSDL quan hệ?",
            "Khóa ngoại là cột (hoặc nhóm cột) ở bảng này tham chiếu tới khóa chính của bảng khác nhằm liên kết dữ liệu và đảm bảo toàn vẹn tham chiếu.",
            [
                ("A", "Tạo liên kết tham chiếu giữa hai bảng và đảm bảo toàn vẹn dữ liệu", true, null),
                ("B", "Thay thế hoàn toàn khóa chính trong mọi bảng", false, "CONFUSE_FK_WITH_PK"),
                ("C", "Lưu trữ dữ liệu đa phương tiện như hình ảnh, video", false, "MISUNDERSTAND_FK_PURPOSE"),
                ("D", "Xóa toàn bộ các bản ghi trùng tên trong bảng", false, "MISUNDERSTAND_FK_DELETE")
            ],
            null, null),
        new(
            "cs11-q16", "cs11-db-key", "SINGLE", 2, true,
            "Cho bảng Lop(MaLop, TenLop) và HocSinh(MaHS, HoTen, MaLop). Cột MaLop trong bảng HocSinh đóng vai trò là gì?",
            "MaLop là khóa chính của bảng Lop, khi xuất hiện trong bảng HocSinh để chỉ học sinh thuộc lớp nào thì nó là Khóa ngoại.",
            [
                ("A", "Khóa chính của bảng HocSinh", false, "CONFUSE_FK_WITH_PK"),
                ("B", "Khóa ngoại tham chiếu đến Lop(MaLop)", true, null),
                ("C", "Khóa thay thế duy nhất bắt buộc không trùng", false, "CONFUSE_FK_UNIQUE"),
                ("D", "Thuộc tính đa trị", false, "CONFUSE_MULTIVALUE")
            ],
            null, null),
        new(
            "cs11-q17", "cs11-db-key", "MULTI", 3, false,
            "Chọn các điều kiện bắt buộc đối với Khóa chính (Primary Key) của một bảng:",
            "Mọi thuộc tính cấu thành khóa chính phải NOT NULL và giá trị khóa chính không được trùng lặp giữa các hàng.",
            [
                ("A", "Giá trị khóa chính phải duy nhất cho mỗi bản ghi", true, null),
                ("B", "Không được phép chứa giá trị rỗng (NULL)", true, null),
                ("C", "Bắt buộc phải là kiểu số nguyên tự tăng", false, "ASSUME_PK_MUST_BE_INT"),
                ("D", "Chỉ có tối đa 1 cột, không thể gồm nhiều cột ghép lại", false, "IGNORE_COMPOSITE_PK")
            ],
            null, null),

        // ============================================================
        // CS11-SQL-BASIC (4 câu: 3 SINGLE, 1 SHORT)
        // ============================================================
        new(
            "cs11-q18", "cs11-sql-basic", "SINGLE", 1, true,
            "Câu lệnh SQL nào lấy ra họ tên và điểm của những học sinh có điểm >= 8.0, sắp xếp điểm giảm dần?",
            "Sử dụng SELECT để chọn cột, WHERE để lọc điều kiện và ORDER BY ... DESC để sắp xếp giảm dần.",
            [
                ("A", "SELECT HoTen, Diem FROM HocSinh WHERE Diem >= 8.0 ORDER BY Diem DESC;", true, null),
                ("B", "SELECT HoTen, Diem FROM HocSinh HAVING Diem >= 8.0 ORDER BY Diem ASC;", false, "CONFUSE_WHERE_HAVING_ASC"),
                ("C", "GET HoTen, Diem IN HocSinh WHERE Diem >= 8.0 SORT BY Diem DESC;", false, "INVALID_SQL_KEYWORDS"),
                ("D", "SELECT * FROM HocSinh ORDER BY Diem DESC WHERE Diem >= 8.0;", false, "WRONG_CLAUSE_ORDER")
            ],
            null, null),
        new(
            "cs11-q19", "cs11-sql-basic", "SINGLE", 2, true,
            "Trong SQL, từ khóa nào dùng để loại bỏ các giá trị trùng lặp trong kết quả truy vấn SELECT?",
            "SELECT DISTINCT trả về các giá trị phân biệt, loại bỏ các dòng trùng nhau.",
            [
                ("A", "UNIQUE", false, "CONFUSE_UNIQUE_CONSTRAINT"),
                ("B", "DISTINCT", true, null),
                ("C", "FILTER", false, "INVALID_SQL_KEYWORD"),
                ("D", "GROUP", false, "CONFUSE_GROUP_BY")
            ],
            null, null),
        new(
            "cs11-q20", "cs11-sql-basic", "SINGLE", 3, false,
            "Toán tử nào trong mệnh đề WHERE dùng để kiểm tra một giá trị nằm trong khoảng từ 7 đến 9 (bao gồm cả hai đầu mút)?",
            "BETWEEN 7 AND 9 tương đương với >= 7 AND <= 9.",
            [
                ("A", "BETWEEN 7 AND 9", true, null),
                ("B", "IN (7, 9)", false, "CONFUSE_IN_WITH_BETWEEN"),
                ("C", "LIKE '7-9'", false, "CONFUSE_LIKE_WITH_BETWEEN"),
                ("D", "RANGE(7, 9)", false, "CONFUSE_PYTHON_RANGE")
            ],
            null, null),
        new(
            "cs11-q21", "cs11-sql-basic", "SHORT", 1, true,
            "Trong SQL, từ khóa nào đứng sau tên bảng để lọc các bản ghi thỏa mãn điều kiện trước khi sắp xếp?",
            "Mệnh đề WHERE dùng để lọc bản ghi theo điều kiện trước khi ORDER BY.",
            null,
            ["WHERE", "where"],
            "Trả lời chính xác từ khóa WHERE."),

        // ============================================================
        // CS11-SQL-JOIN (4 câu: 2 SINGLE, 1 MULTI, 1 SHORT)
        // ============================================================
        new(
            "cs11-q22", "cs11-sql-join", "SINGLE", 2, true,
            "Sự khác biệt chính giữa INNER JOIN và LEFT JOIN giữa hai bảng A và B là gì?",
            "INNER JOIN chỉ giữ các cặp bản ghi khớp ở cả hai bảng, còn LEFT JOIN giữ toàn bộ bản ghi ở bảng bên trái (A) kể cả khi không có bản ghi khớp ở B (các cột của B nhận giá trị NULL).",
            [
                ("A", "INNER JOIN chỉ trả về bản ghi khớp ở cả 2 bảng; LEFT JOIN giữ toàn bộ bảng trái dù bên phải chưa khớp", true, null),
                ("B", "LEFT JOIN tự động xóa các bản ghi bị thiếu dữ liệu ở bảng trái", false, "MISUNDERSTAND_LEFT_JOIN"),
                ("C", "INNER JOIN luôn trả về nhiều dòng hơn LEFT JOIN", false, "WRONG_CARDINALITY"),
                ("D", "Hai phép nối cho kết quả hoàn toàn giống nhau trong mọi trường hợp", false, "CONFLATE_JOIN_TYPES")
            ],
            null, null),
        new(
            "cs11-q23", "cs11-sql-join", "SINGLE", 3, true,
            "Cho bảng Diem(MaHS, MonHoc, DiemSo). Để tính điểm trung bình theo từng môn học, cần dùng hàm gộp và mệnh đề nào?",
            "Hàm AVG(DiemSo) kết hợp GROUP BY MonHoc để tính điểm trung bình cho từng nhóm môn.",
            [
                ("A", "SUM(DiemSo) và ORDER BY MonHoc", false, "CONFUSE_SUM_ORDER"),
                ("B", "AVG(DiemSo) và GROUP BY MonHoc", true, null),
                ("C", "COUNT(DiemSo) và WHERE MonHoc", false, "CONFUSE_COUNT_WHERE"),
                ("D", "MAX(DiemSo) và DISTINCT MonHoc", false, "CONFUSE_MAX_DISTINCT")
            ],
            null, null),
        new(
            "cs11-q24", "cs11-sql-join", "MULTI", 3, false,
            "Chọn các hàm gộp (Aggregate Functions) chuẩn trong SQL thường đi kèm với GROUP BY:",
            "COUNT, SUM, AVG, MIN, MAX là 5 hàm gộp tiêu chuẩn trong SQL.",
            [
                ("A", "COUNT()", true, null),
                ("B", "SUM()", true, null),
                ("C", "AVG()", true, null),
                ("D", "SELECT()", false, "CONFUSE_QUERY_KEYWORD")
            ],
            null, null),
        new(
            "cs11-q25", "cs11-sql-join", "SHORT", 2, true,
            "Viết tên từ khóa SQL dùng để lọc kết quả các nhóm sau khi đã thực hiện GROUP BY:",
            "WHERE lọc từng dòng trước khi gom nhóm; HAVING lọc các nhóm sau GROUP BY.",
            null,
            ["HAVING", "having"],
            "Nêu đúng từ khóa HAVING."),

        // ============================================================
        // CS11-ARRAY (3 câu: 2 SINGLE, 1 SHORT)
        // ============================================================
        new(
            "cs11-q26", "cs11-array", "SINGLE", 1, true,
            "Trong Python, cho danh sách a = [10, 20, 30, 40]. Giá trị của biểu thức a[1] + a[-1] là bao nhiêu?",
            "a[1] = 20 (chỉ số bắt đầu từ 0) và a[-1] = 40 (phần tử cuối cùng), nên 20 + 40 = 60.",
            [
                ("A", "50", false, "ONE_BASED_INDEXING"),
                ("B", "60", true, null),
                ("C", "70", false, "MISREAD_NEGATIVE_INDEX"),
                ("D", "Lỗi IndexError", false, "THINK_NEGATIVE_INDEX_INVALID")
            ],
            null, null),
        new(
            "cs11-q27", "cs11-array", "SINGLE", 2, false,
            "Cho mảng hai chiều m = [[1, 2, 3], [4, 5, 6]]. Để truy cập phần tử có giá trị 6, ta viết như thế nào trong Python?",
            "Hàng thứ hai có chỉ số 1, cột thứ ba có chỉ số 2, do đó m[1][2] == 6.",
            [
                ("A", "m[2][3]", false, "ONE_BASED_INDEXING"),
                ("B", "m[1][2]", true, null),
                ("C", "m[2][1]", false, "SWAP_ROW_COL"),
                ("D", "m[0][2]", false, "WRONG_ROW_INDEX")
            ],
            null, null),
        new(
            "cs11-q28", "cs11-array", "SHORT", 1, true,
            "Trong Python, hàm tích hợp sẵn nào trả về số lượng phần tử của một danh sách (mảng) arr?",
            "Hàm len(arr) trả về độ dài (số phần tử) của danh sách.",
            null,
            ["len", "len()", "len(arr)"],
            "Nêu đúng tên hàm len hoặc len()."),

        // ============================================================
        // CS11-SEARCH-SORT (4 câu: 2 SINGLE, 1 MULTI, 1 SHORT)
        // ============================================================
        new(
            "cs11-q29", "cs11-search-sort", "SINGLE", 2, true,
            "Độ phức tạp thời gian trong trường hợp xấu nhất của thuật toán Tìm kiếm nhị phân (Binary Search) trên mảng n phần tử đã sắp xếp là bao nhiêu?",
            "Mỗi bước tìm kiếm nhị phân giảm kích thước khoảng tìm kiếm đi một nửa, nên số bước tối đa tỉ lệ với log2(n), tức O(log n).",
            [
                ("A", "O(1)", false, "CONFUSE_HASH_O1"),
                ("B", "O(log n)", true, null),
                ("C", "O(n)", false, "CONFUSE_LINEAR_SEARCH"),
                ("D", "O(n^2)", false, "CONFUSE_QUADRATIC_SORT")
            ],
            null, null),
        new(
            "cs11-q30", "cs11-search-sort", "SINGLE", 1, true,
            "Thuật toán sắp xếp nào hoạt động bằng cách liên tục so sánh hai phần tử liền kề và hoán đổi nếu chúng sai thứ tự?",
            "Sắp xếp nổi bọt (Bubble Sort) so sánh và hoán đổi từng cặp phần tử kề nhau.",
            [
                ("A", "Sắp xếp nổi bọt (Bubble Sort)", true, null),
                ("B", "Tìm kiếm tuần tự (Linear Search)", false, "CONFUSE_SEARCH_SORT"),
                ("C", "Tìm kiếm nhị phân (Binary Search)", false, "CONFUSE_SEARCH_SORT"),
                ("D", "Duyệt theo chiều rộng (BFS)", false, "CONFUSE_GRAPH_TRAVERSAL")
            ],
            null, null),
        new(
            "cs11-q31", "cs11-search-sort", "MULTI", 2, false,
            "Chọn các thuật toán sắp xếp cơ bản có độ phức tạp thời gian trung bình và xấu nhất là O(n^2):",
            "Selection Sort, Insertion Sort và Bubble Sort đều có hai vòng lặp lồng nhau dẫn đến độ phức tạp O(n^2).",
            [
                ("A", "Sắp xếp chọn (Selection Sort)", true, null),
                ("B", "Sắp xếp chèn (Insertion Sort)", true, null),
                ("C", "Sắp xếp nổi bọt (Bubble Sort)", true, null),
                ("D", "Sắp xếp trộn (Merge Sort)", false, "CONFUSE_NLOGN_WITH_N2")
            ],
            null, null),
        new(
            "cs11-q32", "cs11-search-sort", "SHORT", 3, true,
            "Nêu điều kiện tiên quyết bắt buộc của dãy dữ liệu đầu vào để có thể áp dụng thuật toán Tìm kiếm nhị phân:",
            "Dữ liệu đầu vào bắt buộc phải được sắp xếp theo thứ tự (tăng dần hoặc giảm dần).",
            null,
            ["đã sắp xếp", "được sắp xếp", "sắp xếp tăng dần", "sắp xếp", "sorted"],
            "Nêu được yêu cầu mảng/dãy phải được sắp xếp theo thứ tự."),

        // ============================================================
        // CS11-COMPLEXITY (3 câu: 1 SINGLE, 1 MULTI, 1 SHORT)
        // ============================================================
        new(
            "cs11-q33", "cs11-complexity", "SINGLE", 2, true,
            "Trong lập trình đệ quy, điều gì xảy ra nếu hàm đệ quy thiếu điều kiện dừng (base case)?",
            "Hàm sẽ gọi lại chính nó vô hạn lần cho đến khi tràn ngăn xếp gọi hàm (Stack Overflow / RecursionError).",
            [
                ("A", "Hàm tự động chuyển sang vòng lặp while", false, "MISUNDERSTAND_RECURSION"),
                ("B", "Gây gọi đệ quy vô hạn dẫn đến lỗi tràn ngăn xếp (RecursionError)", true, null),
                ("C", "Hàm trả về giá trị 0 ngay lập tức", false, "ASSUME_DEFAULT_RETURN"),
                ("D", "Chương trình chạy nhanh hơn với độ phức tạp O(1)", false, "CONFUSE_COMPLEXITY")
            ],
            null, null),
        new(
            "cs11-q34", "cs11-complexity", "MULTI", 3, false,
            "Phát biểu nào dưới đây là ĐÚNG về thứ tự tăng dần của các cấp độ phức tạp thời gian khi n rất lớn?",
            "Khi n tăng lớn: O(1) < O(log n) < O(n) < O(n log n) < O(n^2).",
            [
                ("A", "O(1) nhỏ hơn O(log n)", true, null),
                ("B", "O(n) nhỏ hơn O(n log n)", true, null),
                ("C", "O(n^2) nhỏ hơn O(n log n)", false, "INVERT_COMPLEXITY_ORDER"),
                ("D", "O(log n) nhỏ hơn O(n)", true, null)
            ],
            null, null),
        new(
            "cs11-q35", "cs11-complexity", "SHORT", 3, true,
            "Xác định độ phức tạp thời gian Big-O của đoạn mã gồm hai vòng lặp lồng nhau, mỗi vòng chạy từ 1 đến n:",
            "Mỗi vòng lặp thực hiện n bước độc lập, lồng nhau nên tổng số phép toán là n * n = n^2, độ phức tạp O(n^2).",
            null,
            ["O(n^2)", "O(n2)", "n^2"],
            "Viết đúng độ phức tạp bậc hai O(n^2) và giải thích được hai vòng lặp lồng nhau nhân số bước n * n.")
    ];
}
