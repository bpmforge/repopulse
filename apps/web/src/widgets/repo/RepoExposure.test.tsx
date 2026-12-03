import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RepoExposure, exposureSavedLine } from './RepoExposure.js';

// W30-18. Members read the tag; admins set or clear it; the saved line says
// when the new scores show.

const state = vi.hoisted(() => ({
  data: undefined as unknown,
  mutate: vi.fn(),
  result: undefined as unknown,
  endpoint: '' as string,
}));
vi.mock('../../api/useApiQuery.js', () => ({
  useApiQuery: () => ({ data: state.data, isLoading: false, isError: false }),
  useApiMutation: (d: { endpoint: string }) => {
    state.endpoint = d.endpoint;
    return { mutate: state.mutate, isPending: false, error: null, data: state.result };
  },
  queryKeyFor: () => [],
}));

describe('RepoExposure (W30-18)', () => {
  beforeEach(() => {
    state.data = { exposure: null };
    state.result = undefined;
    state.mutate.mockReset();
  });

  it('says an untagged repository is scored as before', () => {
    render(<RepoExposure repoId="7" canEdit={false} />);
    expect(screen.getByTestId('repo-exposure-current').textContent).toMatch(/Not tagged/);
    // A member reads, and cannot change it.
    expect(screen.queryByTestId('repo-exposure-save')).toBeNull();
  });

  it('shows the tag to a member', () => {
    state.data = { exposure: 'internal' };
    render(<RepoExposure repoId="7" canEdit={false} />);
    expect(screen.getByTestId('repo-exposure-current').textContent).toMatch(/^Internal\./);
  });

  it('lets an admin tag it, and clear it', () => {
    render(<RepoExposure repoId="7" canEdit />);
    const save = screen.getByTestId('repo-exposure-save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByTestId('repo-exposure-not_deployed'));
    fireEvent.click(save);
    expect(state.endpoint).toBe('/repos/{id}/exposure');
    expect(state.mutate).toHaveBeenCalledWith({ exposure: 'not_deployed' });
  });

  it('sends null to clear a tag', () => {
    state.data = { exposure: 'internet_facing' };
    render(<RepoExposure repoId="7" canEdit />);
    fireEvent.click(screen.getByTestId('repo-exposure-none'));
    fireEvent.click(screen.getByTestId('repo-exposure-save'));
    expect(state.mutate).toHaveBeenCalledWith({ exposure: null });
  });

  it('renders nothing against an older API that does not send the field', () => {
    state.data = { id: 7 };
    const { container } = render(<RepoExposure repoId="7" canEdit />);
    expect(container.textContent).toBe('');
  });

  it('says when the new scores will show', () => {
    expect(exposureSavedLine({ exposure: 'internal', reprice: 'queued' })).toMatch(/few minutes/);
    expect(exposureSavedLine({ exposure: 'internal', reprice: 'nightly' })).toMatch(/nightly/);
    expect(exposureSavedLine({ exposure: 'internal', reprice: 'unchanged' })).toMatch(
      /Nothing changed/,
    );
    expect(exposureSavedLine(undefined)).toBeNull();
  });
});
