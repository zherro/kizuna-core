// @vitest-environment jsdom
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('../../../lib/resource-submit', () => ({
  submitResource: vi.fn(async () => ({ ok: true as const, data: { item: { id: '1' } } })),
}));
vi.mock('../../providers/app-preferences-provider', () => ({
  useAppPreferences: () => ({ messages: { wizard: { exitConfirm: 'Sair?' } } }),
}));

import { WizardRail, railStepStatus } from './wizard-rail';
import { WizardStepSelect } from './wizard-top-bar';
import { defineWizard } from './define-wizard';
import { Wizard } from './wizard';

afterEach(cleanup);

describe('railStepStatus', () => {
  it('sem `complete` (passo sem isComplete): ✓ pela posição, como antes', () => {
    expect(railStepStatus(1, 3)).toBe('done');
    expect(railStepStatus(3, 3)).toBe('current');
    expect(railStepStatus(4, 3)).toBe('todo');
  });

  it('com `complete`: ✓ reflete o predicado; passado e incompleto = incomplete', () => {
    expect(railStepStatus(1, 3, true)).toBe('done');
    expect(railStepStatus(1, 3, false)).toBe('incomplete');
    expect(railStepStatus(4, 3, true)).toBe('done');
    expect(railStepStatus(4, 3, false)).toBe('todo');
    expect(railStepStatus(3, 3, false)).toBe('current');
  });
});

describe('<WizardRail> / <WizardStepSelect>', () => {
  const steps = [
    { label: 'Seus dados', complete: false },
    { label: 'Fotos', complete: true },
    { label: 'Pix' },
    { label: 'Revisar' },
  ];

  it('rail: passo passado incompleto tem marcador "incompleto", não ✓', () => {
    const { container } = render(
      <WizardRail steps={steps} current={4} furthest={4} onJump={() => {}} />
    );
    const marks = screen.getAllByRole('img', { name: 'incompleto' });
    expect(marks).toHaveLength(1);
    expect(marks[0].closest('button')?.textContent).toContain('Seus dados');
    // Fotos (complete) e Pix (sem predicado, passado) mantêm o ✓ (svg do lucide)
    const buttons = container.querySelectorAll('button');
    expect(buttons[1].querySelector('svg')).not.toBeNull();
    expect(buttons[2].querySelector('svg')).not.toBeNull();
    expect(buttons[0].querySelector('svg')).toBeNull();
  });

  it('rail sem `complete` em nenhum passo: idêntico ao comportamento antigo', () => {
    render(
      <WizardRail
        steps={[{ label: 'A' }, { label: 'B' }]}
        current={2}
        furthest={2}
        onJump={() => {}}
      />
    );
    expect(screen.queryByRole('img', { name: 'incompleto' })).toBeNull();
  });

  it('seletor: ✓ no completo, "○" + rótulo acessível no incompleto', () => {
    render(<WizardStepSelect steps={steps} current={4} furthest={4} onJump={() => {}} />);
    const options = screen.getAllByRole('option', { hidden: true });
    expect(options[0].textContent).toBe('○ 1. Seus dados');
    expect(options[0].getAttribute('aria-label')).toBe('1. Seus dados (incompleto)');
    expect(options[1].textContent).toBe('✓ 2. Fotos');
    expect(options[1].getAttribute('aria-label')).toBeNull();
    expect(options[2].textContent).toBe('✓ 3. Pix');
    expect(options[3].textContent).toBe('4. Revisar');
  });
});

describe('<Wizard> com isComplete', () => {
  const cfg = (complete?: () => boolean) =>
    defineWizard({
      resource: 'x',
      steps: ['a', 'b'],
      registry: {
        a: {
          key: 'a',
          label: 'Passo A',
          Component: () => <p>conteudo A</p>,
          ...(complete ? { isComplete: complete } : {}),
        },
        b: { key: 'b', label: 'Passo B', Component: () => <p>conteudo B</p> },
      },
    });

  it('passo passado com isComplete=false aparece como incompleto', async () => {
    render(<Wizard config={cfg(() => false)} mode="edit" entities={{}} initialResourceId="1" />);
    fireEvent.click(screen.getByRole('button', { name: /continuar/i }));
    expect(await screen.findByText('conteudo B')).not.toBeNull();
    expect(screen.getAllByRole('img', { name: 'incompleto' }).length).toBeGreaterThan(0);
    expect(
      screen
        .getAllByRole('option', { hidden: true })
        .some((o) => o.getAttribute('aria-label') === '1. Passo A (incompleto)')
    ).toBe(true);
  });

  it('sem isComplete: ✓ pela posição (sem marcador incompleto)', async () => {
    render(<Wizard config={cfg()} mode="edit" entities={{}} initialResourceId="1" />);
    fireEvent.click(screen.getByRole('button', { name: /continuar/i }));
    expect(await screen.findByText('conteudo B')).not.toBeNull();
    expect(screen.queryByRole('img', { name: 'incompleto' })).toBeNull();
    expect(
      screen.getAllByRole('option', { hidden: true }).map((o) => o.textContent)
    ).toContain('✓ 1. Passo A');
  });
});
