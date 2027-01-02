using System.Text.Json;

namespace Modules.Exam.Domain;

// Version 1 preserves scoring for existing quizzes. New quizzes use review-only device signals.
public sealed record SupervisionPolicy(
    int Version, bool ShuffleQuestions, bool ShuffleOptions,
    bool RequireFullscreen, bool TrackFocusLoss, bool BlockClipboard,
    bool DetectDevTools, bool TrackResizeAnomaly, int MaxViolations, bool AutoSubmitOnLimit,
    bool PreventScreenshot = false)
{
    public static SupervisionPolicy From(Quiz quiz) => new(
        quiz.LegacySupervision ? 1 : 2, quiz.ShuffleQuestions, quiz.ShuffleOptions,
        quiz.RequireFullscreen, quiz.TrackFocusLoss, quiz.BlockClipboard, quiz.DetectDevTools,
        quiz.TrackResizeAnomaly, quiz.MaxViolations, quiz.AutoSubmitOnLimit, quiz.PreventScreenshot);

    public string Serialize() => JsonSerializer.Serialize(this, Quiz.MatrixJson);

    public static SupervisionPolicy Read(QuizAttempt attempt)
    {
        if (attempt.AttemptMode == "GRADED" && attempt.SupervisionSnapshot is { } snapshot)
            return JsonSerializer.Deserialize<SupervisionPolicy>(snapshot, Quiz.MatrixJson)!;

        // Practice and historical submissions without a reliable snapshot.
        return new(0, false, false, false, false, false, false, false, 0, false, false);
    }

    public int Weight(string type) => type switch
    {
        "EXIT_FULLSCREEN" when RequireFullscreen => 1,
        "TAB_HIDDEN" or "WINDOW_BLUR" when TrackFocusLoss => 1,
        "SCREENSHOT_ATTEMPT" or "WATERMARK_TAMPER" when PreventScreenshot => 1,
        "DEVTOOLS_SUSPECTED" when DetectDevTools && Version == 1 => 2,
        "RESIZE_ANOMALY" when TrackResizeAnomaly && Version == 1 => 1,
        "MULTI_SESSION" when Version == 1 => 3,
        _ => 0
    };
}
