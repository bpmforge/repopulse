// The mark on a finding whose file is test code (W25-17).
//
// A word, like the shadow mark: "in tests" is a fact about WHERE the finding
// is, not how bad it is, so it borrows no severity colour. Code-quality
// findings in tests are left out of the default list, counts and score;
// secrets and dependency findings in tests are listed anyway, and carry the
// mark so a reader sees the key is in a fixture.

export const TEST_CODE_EXPLAINER =
  'In test code. Code-quality findings here are left out of the default list, the counts and the health score; secrets and dependency findings in tests are always listed.';

export function TestCodeBadge({ className = '' }: { className?: string }): React.JSX.Element {
  return (
    <span
      className={`inline-flex items-center rounded-sm border border-fg-faint px-2 py-1 text-xs text-fg-muted ${className}`}
      title={TEST_CODE_EXPLAINER}
      data-testid="tests-badge"
    >
      in tests
    </span>
  );
}
