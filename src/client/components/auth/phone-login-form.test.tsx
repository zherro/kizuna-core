// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const setUser = vi.fn();
vi.mock('../../providers/auth-provider', () => ({ useAuth: () => ({ user: null, setUser }) }));
vi.mock('../captcha', () => ({ TurnstileWidget: () => null }));

import { PhoneLoginForm } from './phone-login-form';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); setUser.mockReset(); });

describe('PhoneLoginForm', () => {
  it('textos com acento e campos/botões em tamanho de toque (48 px, 16 px)', () => {
    render(<PhoneLoginForm onBack={() => undefined} />);
    const campo = screen.getByLabelText('Celular');
    expect(campo.className).toContain('h-12');
    expect(campo.className).toContain('text-base');
    const botao = screen.getByRole('button', { name: 'Receber código' });
    expect(botao.className).toContain('h-12');
    expect(screen.getByText('Vamos enviar um código de acesso.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Entrar com e-mail' })).toBeTruthy();
  });

  it('número → código → entra e chama onSuccess', async () => {
    const user = { uid: 'u1' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/request')
          ? new Response(JSON.stringify({ message: 'ok', phone: '(65) 9****-0001', codeLength: 6, resendInSec: 60 }), { status: 200 })
          : new Response(JSON.stringify({ message: 'ok', user }), { status: 200 })
      )
    );
    const onSuccess = vi.fn();
    render(<PhoneLoginForm onSuccess={onSuccess} />);
    fireEvent.change(screen.getByLabelText('Celular'), { target: { value: '65999990001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Receber código' }));
    const codigo = await screen.findByLabelText('Código enviado para (65) 9****-0001');
    expect(screen.getByRole('button', { name: 'Trocar número' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reenviar em 60 s' })).toBeTruthy();
    fireEvent.change(codigo, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(user));
    expect(setUser).toHaveBeenCalledWith(user);
  });
});
