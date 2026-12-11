import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import PageSettingsPanel from './PageSettingsPanel';
import { getSubPillarSettingsDefinition } from '../../data/pageSettings.registry';

const panel = (slug: string, onSave: () => void | Promise<void> = vi.fn()) => (
  <MemoryRouter>
    <PageSettingsPanel
      open
      definition={getSubPillarSettingsDefinition(slug)}
      values={{}}
      onClose={vi.fn()}
      onChange={vi.fn()}
      onReset={vi.fn()}
      onSave={onSave}
    />
  </MemoryRouter>
);

describe('PageSettingsPanel', () => {
  it('says when settings take effect, and offers to save them', () => {
    render(panel('content/blog-freshness'));
    expect(screen.getByText('Saved changes apply from the next analysis.')).toBeInTheDocument();
    expect(screen.getByText('Save settings')).toBeInTheDocument();
  });

  it('has nothing to save on a panel that only holds a builder', () => {
    render(panel('schema'));
    expect(screen.queryByText('Save settings')).not.toBeInTheDocument();
    expect(screen.queryByText('Reset defaults')).not.toBeInTheDocument();
    expect(screen.getByText('Close')).toBeInTheDocument();
  });

  it('says so when a save fails', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('offline'));
    render(panel('content/blog-freshness', onSave));
    expect(document.querySelector('s-banner')).toBeNull();

    fireEvent.click(screen.getByText('Save settings'));

    await waitFor(() => expect(document.querySelector('s-banner')).not.toBeNull());
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
