'use client';

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { FormRenderer } from '../form-builder/FormRenderer';
import { validate } from '../form-builder/validate';
import type { FormSchema, FormValues } from '../form-builder/types';
import { useFormAnswers } from './use-form-answers';

export type DynamicFormStepHandle = {
  /** Persist the current answers via `fn_form_result_upsert`. Resolves `true` on success. */
  persist: () => Promise<boolean>;
  /** Current answers as the flat `{ [key]: value }` map emitted by `FormRenderer`. */
  getValues: () => FormValues;
};

type DynamicFormStepProps = {
  formKey: string;
  domain: string;
  referenceId: string;
  /** Reported whenever validity changes — the wizard gates "continuar" on this. */
  onValidChange?: (valid: boolean) => void;
  /** Valores de reserva (ex.: `services.extras` de um import): preenchem, pela `key`, os campos do
   * schema sem resposta salva. Só na carga inicial; ao salvar passam a valer como respostas. */
  fallbackValues?: FormValues | null;
  className?: string;
};

/**
 * Wizard-step wrapper around the form-builder `FormRenderer`. Loads any existing answers for the
 * `(formKey, domain, referenceId)` triple, renders the form, runs `validate()` on every change
 * and reports validity up, and exposes an imperative `persist()` (call it from the wizard's own
 * step-level persist) that upserts through `fn_form_result_upsert`.
 */
export const DynamicFormStep = forwardRef<DynamicFormStepHandle, DynamicFormStepProps>(
  function DynamicFormStep({ formKey, domain, referenceId, onValidChange, fallbackValues, className }, ref) {
    const { data, loading, error, submit } = useFormAnswers({ formKey, domain, referenceId });
    const [values, setValues] = useState<FormValues>({});
    const [hydrated, setHydrated] = useState(false);

    // Formulário ATUAL (ativo) por form_key: edição mostra sempre a versão vigente, mesmo para
    // respostas salvas com um schema antigo. O `schema_snapshot` da captura só vale se o formulário
    // não existir mais (apagado/desativado). Respostas de campos que saíram continuam gravadas.
    const [live, setLive] = useState<{ status: 'loading' | 'found' | 'missing'; schema: FormSchema | null }>({
      status: 'loading',
      schema: null,
    });
    const snapshot =
      data?.schemaSnapshot && Object.keys(data.schemaSnapshot).length > 0 ? data.schemaSnapshot : null;
    const schema: FormSchema | null = live.status === 'found' ? live.schema : live.status === 'missing' ? snapshot : null;

    useEffect(() => {
      if (loading || hydrated) return;
      setValues(data?.answers ?? {});
      setHydrated(true);
    }, [loading, hydrated, data?.answers]);

    useEffect(() => {
      if (!formKey) {
        setLive({ status: 'missing', schema: null });
        return;
      }
      let active = true;
      setLive({ status: 'loading', schema: null });
      (async () => {
        try {
          const query = new URLSearchParams({
            page: '1',
            pageSize: '1',
            'filter.form_key': formKey,
            'filter.active': 'true',
          });
          const response = await fetch(`/api/resources/forms?${query.toString()}`, {
            cache: 'no-store',
          });
          const payload = (await response.json().catch(() => null)) as {
            items?: Array<{ schema?: FormSchema }>;
          } | null;
          if (!active) return;
          const found = payload?.items?.[0]?.schema;
          setLive(found ? { status: 'found', schema: found } : { status: 'missing', schema: null });
        } catch {
          if (active) setLive({ status: 'missing', schema: null });
        }
      })();
      return () => {
        active = false;
      };
    }, [formKey]);

    // Completa com `fallbackValues` uma vez, quando já há schema e respostas carregadas.
    const filledRef = useRef(false);
    useEffect(() => {
      if (filledRef.current || !hydrated || !schema || !fallbackValues) return;
      filledRef.current = true;
      setValues((current) => {
        const next = { ...current };
        let changed = false;
        for (const field of schema.fields ?? []) {
          if (!isBlank(next[field.key])) continue;
          const fallback = fallbackValues[field.key];
          if (isBlank(fallback)) continue;
          next[field.key] = fallback;
          changed = true;
        }
        return changed ? next : current;
      });
    }, [hydrated, schema, fallbackValues]);

    const errors = useMemo(() => (schema ? validate(schema, values) : {}), [schema, values]);
    const valid = Object.keys(errors).length === 0;

    const lastValidRef = useRef<boolean | null>(null);
    useEffect(() => {
      if (lastValidRef.current === valid) return;
      lastValidRef.current = valid;
      onValidChange?.(valid);
    }, [valid, onValidChange]);

    useImperativeHandle(
      ref,
      () => ({
        persist: async () => {
          const row = await submit(values);
          return row != null;
        },
        getValues: () => values,
      }),
      [submit, values]
    );

    if (loading || live.status === 'loading') {
      return (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          Carregando formulario...
        </p>
      );
    }

    if (!schema) {
      return (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          {error || 'Formulario nao encontrado para esta categoria.'}
        </p>
      );
    }

    return (
      <div className={className}>
        {error ? <p className="mb-3 text-xs text-red-400">{error}</p> : null}
        <FormRenderer schema={schema} values={values} onChange={setValues} />
      </div>
    );
  }
);

function isBlank(value: unknown): boolean {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0);
}
