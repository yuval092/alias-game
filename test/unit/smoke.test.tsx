import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HashRouter } from 'react-router-dom';
import Home from '../../src/ui/Home';

// Vitest globals are off, so Testing Library's auto-cleanup doesn't run;
// unmount each render so buttons don't accumulate between tests.
afterEach(cleanup);

describe('scaffold smoke test', () => {
  it('adds numbers', () => {
    expect(1 + 1).toBe(2);
  });

  it('renders the Home shell (router + framer-motion wired)', () => {
    render(
      <HashRouter>
        <Home />
      </HashRouter>,
    );

    expect(screen.getByRole('button', { name: 'Create Room' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join with a code' })).toBeInTheDocument();
  });

  it('reveals the create form when "Create Room" is tapped (no server call)', async () => {
    const user = userEvent.setup();
    render(
      <HashRouter>
        <Home />
      </HashRouter>,
    );

    // Form is hidden before any mode is picked.
    expect(screen.queryByText('Team name')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create Room' }));
    expect(screen.getByText('Team name')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hebrew' })).toBeInTheDocument();
  });
});
