export type AssignmentQuestionType =
  | 'SINGLE'
  | 'MULTI'
  | 'TRUE_FALSE'
  | 'SHORT'
  | 'ESSAY'
  | 'FILE';

export interface QuestionImageRef {
  objectKey: string;
  mimeType: string;
  sizeBytes: number;
  alt?: string;
  position?: number;
}

export interface AssignmentQuestionOptionDto {
  id?: string;
  label: string;
  content: string;
  isCorrect?: boolean;
  position: number;
  images?: QuestionImageRef[];
}

export interface AcceptedAnswersConfig {
  answers: string[];
  caseSensitive?: boolean;
  trimWhitespace?: boolean;
}

export interface AssignmentQuestionDto {
  id?: string;
  assignmentId?: string;
  sourceQuestionId?: string | null;
  topicId?: string | null;
  position: number;
  questionType: AssignmentQuestionType;
  content: string;
  maxPoints: number;
  version?: number;
  options?: AssignmentQuestionOptionDto[];
  acceptedAnswers?: AcceptedAnswersConfig | string[] | null;
  gradingRubric?: { criteria?: string } | null;
  explanation?: string | null;
}

export interface AssignmentRecordDto {
  id: string;
  classId: string;
  createdBy: string;
  title: string;
  assignmentType?: 'HOMEWORK' | 'EXAM' | string;
  description?: string | null;
  instructions?: string | null;
  maxScore: number;
  openAt?: string | null;
  dueAt?: string | null;
  closeAt?: string | null;
  allowLate?: boolean | null;
  showCorrectAnswers: boolean;
  publishGradesPolicy: 'AFTER_GRADING' | 'MANUAL' | string;
  status: 'DRAFT' | 'PUBLISHED' | 'CLOSED' | string;
  rowVersion: number;
  createdAt?: string;
  updatedAt?: string;
  questionCount?: number;
  topics?: Array<{ topicId: string; weight: number }>;
  submittedStudentCount?: number | null;
  mySubmissionStatus?: string | null;
  mySubmissionScore?: number | null;
}

export interface AssignmentDetailResponse {
  assignment: AssignmentRecordDto;
  topics: Array<{ topicId: string; weight: number }>;
  questions: AssignmentQuestionDto[];
  hasSubmissions: boolean;
}

export interface SubmissionAnswerDto {
  id: string;
  assignmentQuestionId: string;
  questionVersion: number;
  questionTypeSnapshot: AssignmentQuestionType;
  contentSnapshot: string;
  maxPointsSnapshot: number;
  selectedOptionIds: string[];
  textAnswer?: string | null;
  attachmentKey?: string | null;
  attachmentMime?: string | null;
  fileSizeBytes?: number | null;
  clientSeq: number;
  gradingStatus: 'PENDING' | 'AUTO_GRADED' | 'NEEDS_MANUAL' | 'GRADED' | string;
  awardedPoints?: number | null;
  isCorrect?: boolean | null;
  feedback?: string | null;
  updatedAt: string;
}

export interface StudentWorkResponse {
  assignment: AssignmentRecordDto;
  hasSubmitted?: boolean;
  submittedAt?: string | null;
  questions: AssignmentQuestionDto[];
  draftSubmission: {
    id: string;
    version: number;
    rowVersion: number;
    updatedAt: string;
    answers: SubmissionAnswerDto[];
  } | null;
  submittedVersions: Array<{
    id: string;
    version: number;
    status: string;
    isLate: boolean;
    needsManualGrading: boolean;
    gradesPublished: boolean;
    score?: number | null;
    feedback?: string | null;
    textContent?: string | null;
    attachmentKey?: string | null;
    scanStatus: string;
    submittedAt?: string | null;
    gradedAt?: string | null;
    answers: SubmissionAnswerDto[];
  }>;
}

export interface AssignmentOverviewResponse {
  assignment: AssignmentRecordDto;
  questions: AssignmentQuestionDto[];
  stats: {
    totalStudents: number;
    submittedCount: number;
    unsubmittedCount: number;
    pendingGradingCount: number;
    gradedCount: number;
  };
  students: Array<{
    studentId: string;
    fullName: string;
    email: string;
    hasSubmitted: boolean;
    latestSubmission: {
      id: string;
      version: number;
      status: string;
      isLate: boolean;
      needsManualGrading: boolean;
      gradesPublished: boolean;
      score?: number | null;
      feedback?: string | null;
      textContent?: string | null;
      attachmentKey?: string | null;
      scanStatus: string;
      submittedAt?: string | null;
      gradedAt?: string | null;
      answers: Array<{
        id: string;
        assignmentQuestionId: string;
        questionTypeSnapshot: AssignmentQuestionType;
        contentSnapshot: string;
        maxPointsSnapshot: number;
        selectedOptionIdsJson?: string | null;
        textAnswer?: string | null;
        attachmentKey?: string | null;
        gradingStatus: string;
        awardedPoints?: number | null;
        isCorrect?: boolean | null;
        feedback?: string | null;
      }>;
    } | null;
  }>;
}
