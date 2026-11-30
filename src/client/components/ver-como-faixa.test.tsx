// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const mockUseAuth = vi.fn();
vi.mock('../providers/auth-provider', () => ({ useAuth: () => mockUseAuth() }));
const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: (m: string) => toastError(m) } }));

import { VerComoFaixa } from './ver-como-faixa';

const assign = vi.fn();
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(window, 'location', { value: { assign }, writable: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('VerComoFaixa', () => {
  it('não renderiza sem impersonado_por_nome', () => {
    mockUseAuth.mockReturnValue({ user: { display_name: 'Ana' } });
    const { container } = render(<VerComoFaixa />);
    expect(container.innerHTML).toBe("");
  });

  it('mostra o nome do alvo e o botão quando impersonado', () => {
    mockUseAuth.mockReturnValue({ user: { display_name: 'Ana', impersonado_por_nome: 'Root' } });
    render(<VerComoFaixa />);
    expect(screen.getByRole('status').textContent).toContain('Você está vendo como Ana');
    expect(screen.getByRole('status').textContent).toContain('só leitura');
    expect(screen.getByRole('button', { name: 'Voltar para minha conta' })).toBeTruthy();
  });

  it('marca o <html> enquanto impersonado e limpa ao desmontar', () => {
    mockUseAuth.mockReturnValue({ user: { display_name: 'Ana', impersonado_por_nome: 'Root' } });
    const { unmount } = render(<VerComoFaixa />);
    expect(document.documentElement.hasAttribute('data-ver-como')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--ver-como-h')).toBe('0px');
    unmount();
    expect(document.documentElement.hasAttribute('data-ver-como')).toBe(false);
  });

  it('clique faz POST em sair e vai para o redirect', async () => {
    mockUseAuth.mockReturnValue({ user: { display_name: 'Ana', impersonado_por_nome: 'Root' } });
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ redirect: '/painel/admin' }) });
    render(<VerComoFaixa />);
    fireEvent.click(screen.getByRole('button', { name: 'Voltar para minha conta' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/painel/admin'));
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/ver-como/sair', { method: 'POST' });
  });

  it('400 (visão expirada) manda para /painel sem erro', async () => {
    mockUseAuth.mockReturnValue({ user: { display_name: 'Ana', impersonado_por_nome: 'Root' } });
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ message: 'x' }) });
    render(<VerComoFaixa />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/painel'));
    expect(toastError).not.toHaveBeenCalled();
  });

  it('outra falha mostra toast', async () => {
    mockUseAuth.mockReturnValue({ user: { display_name: 'Ana', impersonado_por_nome: 'Root' } });
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({ message: 'Falhou' }) });
    render(<VerComoFaixa />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Falhou'));
    expect(assign).not.toHaveBeenCalled();
  });
});
