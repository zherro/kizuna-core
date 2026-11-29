'use client';

import { DynamicStepForm } from '../../dynamic-step-form';
import { useAppPreferences } from '../../../providers/app-preferences-provider';
import type { WizardMessages } from '@/i18n/messages';
import type { ResourceScreenField } from '../../../../types';
import type { WizardStepProps } from '../../wizard/types';
import type { ServiceWizardState } from '../service-type';

/**
 * Motivos aceitos pelo CHECK de `service_moderations.rejection_reason` (plugin `services`) — a
 * lista de valores vem DAQUI, não das chaves de `messages` (que só dão o rótulo). Antes os
 * valores saíam de `messages.wizard.moderation.reasons`, que tinha chaves que o banco não aceita
 * (`missing_info`, `spam`, `price_invalid`…): recusar com esses motivos dava erro 400.
 */
export const SERVICE_REJECTION_REASONS = [
  'incomplete',
  'wrong_category',
  'misleading',
  'duplicate',
  'inappropriate_content',
  'policy_violation',
  'other',
] as const;

const DEFAULT_REASON_LABEL: Record<(typeof SERVICE_REJECTION_REASONS)[number], string> = {
  incomplete: 'Faltam informações (ex.: sem foto)',
  wrong_category: 'Categoria errada',
  misleading: 'Preço ou informação enganosa',
  duplicate: 'Anúncio repetido',
  inappropriate_content: 'Conteúdo inadequado',
  policy_violation: 'Serviço proibido / fora das regras',
  other: 'Outro motivo',
};

function buildFields(t: WizardMessages['moderation']): ResourceScreenField[] {
  const reasons = t.reasons as Record<string, string | undefined>;
  return [
    {
      name: 'decision',
      label: t.decision,
      type: 'select',
      options: [
        { value: 'approved', label: t.approve },
        { value: 'rejected', label: t.reject },
        { value: 'escalated', label: t.escalate },
      ],
    },
    {
      name: 'rejectionReason',
      label: t.reasonLabel,
      type: 'select',
      options: SERVICE_REJECTION_REASONS.map((value) => ({
        value,
        label: reasons[value] ?? DEFAULT_REASON_LABEL[value],
      })),
      required: false,
    },
    {
      name: 'decisionNote',
      label: t.noteLabel,
      type: 'textarea',
      placeholder: t.notePlaceholder,
      required: false,
      maxLength: 1000,
    },
  ];
}

/**
 * Passo só de `mode === 'review'` (o engine decide `mode`; o gate de permissão fica na página).
 * Config-driven via `DynamicStepForm`. O `persist` do registry chama `moderateService(...)`.
 * "Motivo da recusa" sempre renderiza (o engine não tem campo condicional); só vai pro RPC
 * quando `decision === 'rejected'` — e aí é obrigatório (`canContinue` no registry).
 * É o passo `reviewDecision`: o único que valida na revisão, alcançável de qualquer passo pelo
 * atalho "Decidir" do wizard.
 */
export function StepModeration({ state, patch }: WizardStepProps<ServiceWizardState>) {
  const { messages } = useAppPreferences();
  const t = messages.wizard.moderation;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t.title}</h2>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DynamicStepForm
        fields={buildFields(t)}
        values={{
          decision: state.decision,
          rejectionReason: state.rejectionReason,
          decisionNote: state.decisionNote,
        }}
        onChange={(name, value) => {
          if (name === 'decision') patch({ decision: String(value) });
          if (name === 'rejectionReason') patch({ rejectionReason: String(value) });
          if (name === 'decisionNote') patch({ decisionNote: String(value) });
        }}
      />

      {state.decision === 'rejected' && !state.rejectionReason ? (
        <p role="status" className="text-sm text-muted-foreground">
          {(t as { reasonRequired?: string }).reasonRequired ?? 'Escolha o motivo da recusa.'}
        </p>
      ) : null}
    </div>
  );
}
