import { render } from '@solidjs/testing-library';
import { expect, it } from 'vitest';
import Home from './index.tsx';

it('shows the product name and the health link', () => {
  const { getByRole, getByText } = render(() => <Home />);
  expect(getByRole('heading', { name: 'Scholar Analytics' })).toBeInTheDocument();
  expect(getByText('/api/health')).toHaveAttribute('href', '/api/health');
});
