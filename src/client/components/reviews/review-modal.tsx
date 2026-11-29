'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2, X } from 'lucide-react';
import { ModalPanel } from '../ui-better-soft/overlay/modal-panel';
import { Textarea } from '../ui/textarea';
import { useAuth } from '../../providers/auth-provider';
import { RatingInput } from './rating-input';
import { ReviewTags } from './review-tags';
import { submitReview, useReviewTags } from './use-reviews';
import type { ReviewView } from './types';

type ReviewModalProps = {
  open: boolean;
  onClose: () => void;
  domain: string;
  /** = referenceId of the rated entity. Comes from props, never a form field. */
  serviceId: string;
  /** Author id — informational only; the server derives it from the JWT. */
  customerId: string;
  existingReview?: ReviewView | null;
  onSubmitted?: (review: ReviewView) => void;
  /** Título da janela (padrão "Como foi o serviço?"). */
  title?: string;
  /** Linha de apoio sob o título (ex.: "Limpeza de ar-condicionado com Paulo"). */
  subtitle?: string;
};

// i18n(track-e): reviews.modal.*
const COMMENT_MAX = 1000;
const NOTA_PALAVRA = ['', 'Ruim', 'Fraco', 'Bom', 'Muito bom', 'Excelente!'];

/**
 * Janela de avaliação (bottom sheet no celular). Uma decisão por vez: primeiro só as estrelas;
 * escolhida a nota, aparecem os toques rápidos (tags do domínio — o bloco some se não houver
 * nenhuma) e o comentário, ambos opcionais, e UM botão "Enviar avaliação". Toques ≥ 44 px,
 * campo de texto 16 px (o celular não dá zoom). Quem pode avaliar é decidido no banco
 * (`fn_review_create` → validador do domínio); a mensagem de recusa já vem em português.
 */
export function ReviewModal({
  open,
  onClose,
  domain,
  serviceId,
  customerId,
  existingReview,
  onSubmitted,
  title,
  subtitle,
}: Readonly<ReviewModalProps>) {
  void customerId;
  const { user } = useAuth();
  const { tags, loading: tagsLoading } = useReviewTags(domain);
  const selectableTags = useMemo(() => tags.filter((tag) => tag.selectable && tag.active), [tags]);

  const isEdit = Boolean(existingReview);
  const [rating, setRating] = useState(existingReview?.rating ?? 0);
  const [comment, setComment] = useState(existingReview?.comment ?? '');
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>(
    existingReview?.tags.map((t) => t.slug) ?? []
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reabrir zera o formulário
    setRating(existingReview?.rating ?? 0);
    setComment(existingReview?.comment ?? '');
    setSelectedSlugs(existingReview?.tags.map((t) => t.slug) ?? []);
    setError('');
    setSubmitting(false);
  }, [open, existingReview]);

  const toggleTag = (slug: string) => {
    setSelectedSlugs((current) =>
      current.includes(slug) ? current.filter((s) => s !== slug) : [...current, slug]
    );
  };

  const handleSubmit = async () => {
    if (rating < 1) {
      setError('Toque nas estrelas para dar a sua nota.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const tagIds = selectableTags
        .filter((tag) => selectedSlugs.includes(tag.slug))
        .map((tag) => tag.id);
      const result = await submitReview({
        domain,
        referenceId: serviceId,
        rating,
        comment,
        tagIds,
        existingReviewId: existingReview?.id,
      });
      onSubmitted?.(result);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Não deu para salvar sua avaliação agora. Tente de novo em instantes.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const unauthorized = !user;
  const heading = title ?? (isEdit ? 'Ajustar minha avaliação' : 'Como foi o serviço?');

  return (
    <ModalPanel open={open} onClose={onClose} anchor="bottom-sheet">
      <div className="flex max-h-[85dvh] flex-col gap-5 overflow-y-auto" aria-label={heading}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold leading-tight">{heading}</h2>
            {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="-mr-2 -mt-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        {unauthorized ? (
          <div className="rounded-xl bg-muted/50 p-4 text-sm">
            <p className="font-medium">Entre para avaliar</p>
            <p className="mt-1 text-muted-foreground">
              É preciso entrar na sua conta para deixar uma avaliação.
            </p>
            <Link
              href="/login"
              className="mt-3 inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
            >
              Ir para o login
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center gap-1">
              <RatingInput
                value={rating}
                onChange={(n) => {
                  setRating(n);
                  setError('');
                }}
                size="lg"
                disabled={submitting}
                label="Sua nota, de 1 a 5 estrelas"
              />
              <p className="min-h-6 text-base font-semibold" aria-live="polite">
                {rating > 0 ? (
                  NOTA_PALAVRA[rating]
                ) : (
                  <span className="font-normal text-muted-foreground">Toque nas estrelas</span>
                )}
              </p>
            </div>

            {rating > 0 ? (
              <>
                {!tagsLoading && selectableTags.length > 0 ? (
                  <div>
                    <span className="mb-2 block text-sm font-medium">
                      O que se destacou? <span className="text-muted-foreground">(opcional)</span>
                    </span>
                    <ReviewTags
                      tags={selectableTags}
                      selected={selectedSlugs}
                      onToggle={toggleTag}
                    />
                  </div>
                ) : null}

                <div>
                  <label htmlFor="review-comment" className="mb-2 block text-sm font-medium">
                    Quer contar mais? <span className="text-muted-foreground">(opcional)</span>
                  </label>
                  <Textarea
                    id="review-comment"
                    value={comment}
                    maxLength={COMMENT_MAX}
                    disabled={submitting}
                    rows={3}
                    className="text-base"
                    onChange={(event) => setComment(event.target.value)}
                    placeholder="Ex.: chegou na hora, explicou tudo e deixou limpo."
                  />
                  {comment.length > COMMENT_MAX - 100 ? (
                    <span className="mt-1 block text-right text-xs text-muted-foreground">
                      {comment.length}/{COMMENT_MAX}
                    </span>
                  ) : null}
                </div>
              </>
            ) : null}

            {error ? (
              <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            ) : null}

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={submitting || rating < 1}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-base font-bold text-primary-foreground transition active:scale-[0.98] disabled:opacity-50"
              >
                {submitting ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null}
                {submitting ? 'Enviando…' : isEdit ? 'Salvar' : 'Enviar avaliação'}
              </button>
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="h-11 w-full rounded-2xl text-sm font-medium text-muted-foreground transition hover:bg-accent"
              >
                Agora não
              </button>
            </div>
          </>
        )}
      </div>
    </ModalPanel>
  );
}
