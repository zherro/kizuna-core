// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const setUser = vi.fn();
vi.mock('../../providers/auth-provider', () => ({ useAuth: () => ({ user: null, setUser }) }));
vi.mock('../captcha', () => ({ TurnstileWidget: () => null }));
vi.mock('./social-login-buttons', () => ({ SocialLoginButtons: () => null }));
vi.mock('./phone-login-form', () => ({ PhoneLoginForm: () => null }));
vi.mock('next/link', () => ({
  default: (p: { href: string; children: React.ReactNode }) => <a href={p.href}>{p.children}</a>,
}));

import { RegisterForm } from './register-form';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setUser.mockReset();
});

function preencher() {
  fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ana' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@exemplo.com' } });
  fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'segredo1' } });
  fireEvent.change(screen.getByLabelText('Confirmar senha'), { target: { value: 'segredo1' } });
}

function corpoEnviado(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

const resposta = () =>
  new Response(JSON.stringify({ message: 'ok', user: { user_id: 'u1' } }), { status: 201 });

describe('RegisterForm — termos', () => {
  it('padrão: mostra o checkbox e não envia sem marcar', async () => {
    const fetchMock = vi.fn(async () => resposta());
    vi.stubGlobal('fetch', fetchMock);
    render(<RegisterForm />);
    expect(screen.getByRole('checkbox')).toBeTruthy();
    preencher();
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta' }));
    expect(await screen.findByText('Você precisa aceitar os termos para continuar.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('padrão: marcado, envia acceptTerms: true', async () => {
    const fetchMock = vi.fn(async () => resposta());
    vi.stubGlobal('fetch', fetchMock);
    render(<RegisterForm />);
    preencher();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(corpoEnviado(fetchMock).acceptTerms).toBe(true);
  });

  it('requireTerms={false}: sem checkbox e sem acceptTerms no corpo', async () => {
    const fetchMock = vi.fn(async () => resposta());
    vi.stubGlobal('fetch', fetchMock);
    render(<RegisterForm requireTerms={false} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    preencher();
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(corpoEnviado(fetchMock)).not.toHaveProperty('acceptTerms');
    expect(corpoEnviado(fetchMock)).toMatchObject({ name: 'Ana', email: 'ana@exemplo.com' });
  });
});
