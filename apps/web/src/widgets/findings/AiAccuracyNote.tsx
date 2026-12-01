import { RELEASE_ACCURACY, percent } from '../../about/accuracy.js';

// Published accuracy beside AI verdicts (W28-05, rule AI-1: make clear how
// well the system does what it does).
//
// The release's published numbers measure the deterministic checks only
// (release-accuracy.json `scope`: "No AI model tier is measured"). Quoting
// them next to an AI verdict as if they were the model's score would be a
// claim the benchmark does not make, so the note says both halves: what is
// measured, and that AI verdicts are not in it yet.

export function AiAccuracyNote({ compact = false }: { compact?: boolean }) {
  const a = RELEASE_ACCURACY;
  const numbers = `precision ${percent(a.total.precision)}, recall ${percent(a.total.recall)}`;
  return (
    <span className="text-sm text-fg-muted" data-testid="ai-accuracy-note">
      {compact
        ? `Published accuracy (v${a.release}, deterministic checks): ${numbers}; AI verdicts not measured yet.`
        : `AI verdicts are not in this release's published accuracy yet. The published numbers (v${a.release}: ${numbers}) cover the deterministic checks only.`}{' '}
      {/* A plain link: the note also renders where no router is mounted. */}
      <a
        href="/about"
        className="text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        data-testid="ai-accuracy-about"
      >
        How it is measured
      </a>
    </span>
  );
}
