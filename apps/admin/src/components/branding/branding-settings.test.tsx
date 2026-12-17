import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteBranding } from '@gt-sales/contracts';

import { BrandingForm } from './branding-settings';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const logoFromFile = vi.hoisted(() => vi.fn<(file: File) => Promise<string>>());
vi.mock('../../lib/logo-image', () => ({
  LOGO_ACCEPT: 'image/png',
  logoFromFile,
}));

const onSave = vi.fn<(branding: SiteBranding) => Promise<string | undefined>>();

function renderForm(initial: SiteBranding | null = null, readOnly = false) {
  return render(
    <BrandingForm
      siteName="Get Canada Sim"
      initial={initial}
      onSave={onSave}
      readOnly={readOnly}
    />,
  );
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save branding' }));

beforeEach(() => {
  onSave.mockReset();
  onSave.mockResolvedValue(undefined);
  logoFromFile.mockReset();
});

describe('BrandingForm', () => {
  it('saves the preset the owner picks', async () => {
    renderForm();
    fireEvent.click(screen.getByRole('radio', { name: 'Teal' }));
    save();
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({ accentColor: '#0f766e', logo: null }),
    );
  });

  it('takes a custom hex and refuses one that is not #rrggbb', async () => {
    renderForm();
    const hex = screen.getByLabelText('Custom colour');
    fireEvent.change(hex, { target: { value: '#12' } });
    expect(screen.getByText('Enter a colour as #rrggbb, such as #2563eb.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save branding' })).toHaveProperty('disabled', true);
    fireEvent.change(hex, { target: { value: '#AB12CD' } });
    save();
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({ accentColor: '#ab12cd', logo: null }),
    );
  });

  it('uploads a logo, previews it and saves it', async () => {
    logoFromFile.mockResolvedValue(PNG);
    const { container } = renderForm();
    const file = new File(['x'], 'logo.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload logo'), { target: { files: [file] } });
    await waitFor(() => expect(container.querySelector(`img[src="${PNG}"]`)).not.toBeNull());
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ accentColor: null, logo: PNG }));
  });

  it('says why a logo was refused and keeps the one it had', async () => {
    logoFromFile.mockRejectedValue(new Error('That image is over 5 MB. Choose a smaller one.'));
    renderForm({ accentColor: '#7c3aed', logo: PNG });
    const file = new File(['x'], 'huge.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload logo'), { target: { files: [file] } });
    expect(await screen.findByText('That image is over 5 MB. Choose a smaller one.')).toBeTruthy();
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ accentColor: '#7c3aed', logo: PNG }));
  });

  it('resets to the default colour and no logo', async () => {
    renderForm({ accentColor: '#7c3aed', logo: PNG });
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ accentColor: null, logo: null }));
  });

  it('shows a save failure on the form', async () => {
    onSave.mockResolvedValue('Branding needs a database update first.');
    renderForm();
    save();
    expect(await screen.findByText('Branding needs a database update first.')).toBeTruthy();
  });

  it('lets only an owner change it', () => {
    renderForm(null, true);
    expect(screen.getByRole('button', { name: 'Save branding' })).toHaveProperty('disabled', true);
    expect(screen.getByText('Only an owner can change this site’s branding.')).toBeTruthy();
  });
});
