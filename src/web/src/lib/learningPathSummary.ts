export type PedagogicalGroup = 'ADD' | 'REINFORCE';

export interface ParsedWeaknessItem {
  topicId?: string;
  topicName?: string;
  explanation: string;
  commonMistakes: string[];
}

export interface ParsedLearningPathSummary {
  summary: string;
  strengths: string[];
  weaknesses: ParsedWeaknessItem[];
  stepGroups: Record<string, PedagogicalGroup>;
}

export function parseLearningPathSummary(raw?: string | null): ParsedLearningPathSummary {
  if (!raw || !raw.trim()) {
    return { summary: '', strengths: [], weaknesses: [], stepGroups: {} };
  }

  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as {
        summary?: unknown;
        strengths?: unknown;
        weaknesses?: unknown;
        step_groups?: unknown;
      };
      if (obj && typeof obj === 'object' && typeof obj.summary === 'string') {
        const strengths = Array.isArray(obj.strengths)
          ? obj.strengths
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              .map((x) => x.trim())
          : [];

        const weaknesses: ParsedWeaknessItem[] = [];
        if (Array.isArray(obj.weaknesses)) {
          for (const w of obj.weaknesses) {
            if (typeof w === 'string' && w.trim()) {
              weaknesses.push({ explanation: w.trim(), commonMistakes: [] });
            } else if (w && typeof w === 'object') {
              const rec = w as Record<string, unknown>;
              const explanation =
                typeof rec.explanation === 'string' ? rec.explanation.trim() : '';
              if (!explanation) continue;
              const topicId =
                typeof rec.topic_id === 'string'
                  ? rec.topic_id
                  : typeof rec.topicId === 'string'
                    ? rec.topicId
                    : undefined;
              const topicName =
                typeof rec.topic_name === 'string'
                  ? rec.topic_name.trim()
                  : typeof rec.topicName === 'string'
                    ? rec.topicName.trim()
                    : undefined;
              const rawMistakes = Array.isArray(rec.common_mistakes)
                ? rec.common_mistakes
                : Array.isArray(rec.commonMistakes)
                  ? rec.commonMistakes
                  : [];
              const commonMistakes = rawMistakes
                .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
                .map((m) => m.trim());
              weaknesses.push({ topicId, topicName, explanation, commonMistakes });
            }
          }
        }

        const stepGroups: Record<string, PedagogicalGroup> = {};
        if (obj.step_groups && typeof obj.step_groups === 'object' && !Array.isArray(obj.step_groups)) {
          for (const [tid, val] of Object.entries(obj.step_groups as Record<string, unknown>)) {
            if (typeof val === 'string') {
              const norm = val.trim().toUpperCase();
              if (norm === 'ADD' || norm === 'REINFORCE') {
                stepGroups[tid] = norm;
              }
            }
          }
        }

        return {
          summary: obj.summary.trim(),
          strengths,
          weaknesses,
          stepGroups,
        };
      }
    } catch {
      // Plain text fallback
    }
  }

  return { summary: trimmed, strengths: [], weaknesses: [], stepGroups: {} };
}

export function resolvePedagogicalGroup(
  topicId: string,
  explicitGroup?: string | null,
  stepGroups?: Record<string, PedagogicalGroup>,
): PedagogicalGroup {
  const norm = explicitGroup?.trim().toUpperCase();
  if (norm === 'ADD' || norm === 'REINFORCE') return norm;
  if (stepGroups && stepGroups[topicId]) return stepGroups[topicId];
  return 'REINFORCE';
}
