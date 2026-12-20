'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../providers/auth-provider';
import type {
  ModerateReviewArgs,
  ReviewListFilter,
  ReviewListSort,
  ReviewStats,
  ReviewStatus,
  ReviewTagOption,
  ReviewView,
  SubmitReviewInput,
} from './types';

/**
 * Thin data hooks over the generic resource route (`/api/resources/*`) for the
 * reviews plugin. Writes go through the 3 RPCs exposed as resource keys
 * (`fn_review_create`, `fn_review_moderation_request`, `fn_review_moderate`).
 *
 * `isMine` is computed here (never emitted by the server `mapOutput`): the hooks
 * read the current user id from `useAuth()` and compare it against whatever
 * identity hint the row carries (`isMine` / `id_customer` / `idCustomer`), or —
 * for `useMyReview` — the row is mine by construction (its id comes from
 * `fn_review_eligibility`, which only returns the caller's own review).
 */

const RESOURCE_BASE = '/api/resources';

type RawRecord = Record<string, unknown>;

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function pick<T>(r: RawRecord, camel: string, snake: string, fallback: T): T {
  const v = r[camel] ?? r[snake];
  return (v === undefined || v === null ? fallback : v) as T;
}

function coerceTags(raw: unknown): { slug: string; label: string }[] {
  return asArray(raw)
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const e = entry as RawRecord;
      const slug = String(e.slug ?? e.tag_slug_snapshot ?? e.tagSlugSnapshot ?? '');
      const label = String(e.label ?? e.tag_label_snapshot ?? e.tagLabelSnapshot ?? slug);
      if (!slug) return null;
      return { slug, label };
    })
    .filter((t): t is { slug: string; label: string } => t !== null);
}

export function coerceReview(raw: unknown, currentUserId: string | null): ReviewView | null {
  const record = (Array.isArray(raw) ? raw[0] : raw) as RawRecord | null;
  if (!record || typeof record !== 'object') return null;

  const ownerId = String(
    record.idCustomer ?? record.id_customer ?? record.authorId ?? record.author_id ?? ''
  );
  const explicitMine = record.isMine ?? record.is_mine;
  const isMine =
    typeof explicitMine === 'boolean'
      ? explicitMine
      : Boolean(currentUserId && ownerId && ownerId === currentUserId);

  return {
    id: String(pick(record, 'id', 'id', '')),
    domain: String(pick(record, 'domain', 'domain', '')),
    referenceId: String(pick(record, 'referenceId', 'reference_id', '')),
    rating: Number(pick(record, 'rating', 'rating', 0)),
    comment: String(pick(record, 'comment', 'comment', '') ?? ''),
    tags: coerceTags(record.tags ?? record.reviewTags ?? record.review_tag_links),
    authorName: String(pick(record, 'authorName', 'author_name', '') ?? ''),
    createdAt: String(pick(record, 'createdAt', 'created_at', '')),
    status: (pick(record, 'status', 'status', 'published') as ReviewStatus) ?? 'published',
    isMine,
  };
}

function coerceStats(raw: unknown): ReviewStats | null {
  const record = (Array.isArray(raw) ? raw[0] : raw) as RawRecord | null;
  if (!record || typeof record !== 'object') return null;
  const distRaw = (pick(record, 'dist', 'dist', {}) ?? {}) as Record<string, unknown>;
  const dist = {
    '1': Number(distRaw['1'] ?? 0),
    '2': Number(distRaw['2'] ?? 0),
    '3': Number(distRaw['3'] ?? 0),
    '4': Number(distRaw['4'] ?? 0),
    '5': Number(distRaw['5'] ?? 0),
  };
  return {
    domain: String(pick(record, 'domain', 'domain', '')),
    referenceId: String(pick(record, 'referenceId', 'reference_id', '')),
    totalReviews: Number(pick(record, 'totalReviews', 'total_reviews', 0)),
    averageRating: Number(pick(record, 'averageRating', 'average_rating', 0)),
    dist,
  };
}

function coerceTagOption(raw: unknown): ReviewTagOption | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as RawRecord;
  return {
    id: String(pick(r, 'id', 'id', '')),
    slug: String(pick(r, 'slug', 'slug', '')),
    label: String(pick(r, 'label', 'label', '')),
    domain: (pick(r, 'domain', 'domain', null) as string | null) ?? null,
    sortOrder: Number(pick(r, 'sortOrder', 'sort_order', 0)),
    selectable: Boolean(pick(r, 'selectable', 'selectable', true)),
    active: Boolean(pick(r, 'active', 'active', true)),
  };
}

async function readJson(response: Response): Promise<{ ok: boolean; body: RawRecord | null }> {
  const body = (await response.json().catch(() => null)) as RawRecord | null;
  return { ok: response.ok, body };
}

function messageFrom(body: RawRecord | null, fallback: string): string {
  const m = body?.message;
  return typeof m === 'string' && m ? m : fallback;
}

// ---------------------------------------------------------------------------
// useReviewStats — ONLY hits /api/resources/review_stats
// ---------------------------------------------------------------------------

export function useReviewStats(domain: string, referenceId: string) {
  const [data, setData] = useState<ReviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const activeRef = useRef(true);

  const enabled = Boolean(domain) && Boolean(referenceId);

  const reload = useCallback(async () => {
    if (!enabled) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({
        page: '1',
        pageSize: '1',
        'filter.domain': domain,
        'filter.reference_id': referenceId,
      });
      const res = await fetch(`${RESOURCE_BASE}/review_stats?${query.toString()}`, {
        cache: 'no-store',
      });
      const { ok, body } = await readJson(res);
      if (!activeRef.current) return;
      if (!ok) {
        setError(messageFrom(body, 'Não foi possível carregar o resumo das avaliações.'));
        return;
      }
      const first = asArray(body?.items)[0] ?? null;
      setData(first ? coerceStats(first) : null);
    } catch {
      if (activeRef.current) setError('Erro de conexão ao carregar o resumo.');
    } finally {
      if (activeRef.current) setLoading(false);
    }
  }, [enabled, domain, referenceId]);

  useEffect(() => {
    activeRef.current = true;
    void reload();
    return () => {
      activeRef.current = false;
    };
  }, [reload]);

  // `reload` is additive to the frozen `{ data, loading, error }` contract (retry in §13).
  return { data, loading, error, reload };
}

// ---------------------------------------------------------------------------
// useReviewList
// ---------------------------------------------------------------------------

type UseReviewListOpts = {
  filter?: ReviewListFilter;
  sort?: ReviewListSort;
  pageSize?: number;
  /** Admin/moderation: don't pin `status=published` (RLS widens the rows). */
  includeAllStatuses?: boolean;
};

export function useReviewList(domain: string, referenceId: string, opts: UseReviewListOpts = {}) {
  const { pageSize = 10, includeAllStatuses = false } = opts;
  const { user } = useAuth();
  const currentUserId = user?.user_id ?? null;

  const [items, setItems] = useState<ReviewView[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilterState] = useState<ReviewListFilter>(opts.filter ?? 'all');
  const [sort, setSort] = useState<ReviewListSort>(opts.sort ?? 'recent');
  const activeRef = useRef(true);

  const enabled = Boolean(domain) && Boolean(referenceId);

  const load = useCallback(
    async (targetPage: number) => {
      if (!enabled) {
        setItems([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      try {
        const query = new URLSearchParams({
          page: String(targetPage),
          pageSize: String(pageSize),
          orderBy: 'created_at',
          orderDirection: sort === 'oldest' ? 'asc' : 'desc',
          'filter.domain': domain,
          'filter.reference_id': referenceId,
        });
        if (!includeAllStatuses) query.set('filter.status', 'published');
        if (filter !== 'all') query.set('filter.rating', filter);

        const res = await fetch(`${RESOURCE_BASE}/reviews?${query.toString()}`, {
          cache: 'no-store',
        });
        const { ok, body } = await readJson(res);
        if (!activeRef.current) return;
        if (!ok) {
          setError(messageFrom(body, 'Não foi possível carregar as avaliações.'));
          return;
        }
        const rows = asArray(body?.items)
          .map((row) => coerceReview(row, currentUserId))
          .filter((r): r is ReviewView => r !== null);
        setItems(rows);
        setPage(typeof body?.page === 'number' ? (body.page as number) : targetPage);
        const rawTotal = typeof body?.total === 'number' ? (body.total as number) : rows.length;
        setTotal(Math.max(rawTotal, rows.length));
      } catch {
        if (activeRef.current) setError('Erro de conexão ao carregar as avaliações.');
      } finally {
        if (activeRef.current) setLoading(false);
      }
    },
    [enabled, domain, referenceId, pageSize, filter, sort, includeAllStatuses, currentUserId]
  );

  useEffect(() => {
    activeRef.current = true;
    void load(1);
    return () => {
      activeRef.current = false;
    };
  }, [load]);

  const setFilter = useCallback((next: ReviewListFilter) => {
    setFilterState(next);
    setPage(1);
  }, []);

  const goToPage = useCallback(
    (next: number) => {
      void load(next);
    },
    [load]
  );

  return {
    items,
    page,
    total,
    loading,
    error,
    filter,
    sort,
    setPage: goToPage,
    setFilter,
    setSort,
    reload: () => load(page),
  };
}

// ---------------------------------------------------------------------------
// useReviewTags
// ---------------------------------------------------------------------------

export function useReviewTags(domain?: string) {
  const [tags, setTags] = useState<ReviewTagOption[]>([]);
  const [loading, setLoading] = useState(true);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    (async () => {
      setLoading(true);
      try {
        const query = new URLSearchParams({
          page: '1',
          pageSize: '200',
          orderBy: 'sort_order',
          orderDirection: 'asc',
          'filter.active': 'true',
        });
        const res = await fetch(`${RESOURCE_BASE}/review_tags?${query.toString()}`, {
          cache: 'no-store',
        });
        const { ok, body } = await readJson(res);
        if (!activeRef.current) return;
        if (!ok) {
          setTags([]);
          return;
        }
        const all = asArray(body?.items)
          .map(coerceTagOption)
          .filter((t): t is ReviewTagOption => t !== null);
        const scoped = domain ? all.filter((t) => t.domain === null || t.domain === domain) : all;
        setTags(scoped);
      } catch {
        if (activeRef.current) setTags([]);
      } finally {
        if (activeRef.current) setLoading(false);
      }
    })();
    return () => {
      activeRef.current = false;
    };
  }, [domain]);

  return { tags, loading };
}

// ---------------------------------------------------------------------------
// useMyReview
// ---------------------------------------------------------------------------

export function useMyReview(domain: string, referenceId: string) {
  const { user } = useAuth();
  const currentUserId = user?.user_id ?? null;
  const [review, setReview] = useState<ReviewView | null>(null);
  const [loading, setLoading] = useState(true);
  const activeRef = useRef(true);

  const reload = useCallback(async () => {
    if (!currentUserId || !domain || !referenceId) {
      setReview(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // 1) Qual é a MINHA avaliação? `fn_review_eligibility` só devolve `review_id` da linha com
      // `id_customer` = sessão. Não filtramos `reviews` por `id_customer` direto: a rota genérica
      // recusa filtro por coluna fora do `select` (seria oráculo de quem avaliou o quê).
      const elig = await fetch(`${RESOURCE_BASE}/fn_review_eligibility`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_domain: domain, p_reference_id: referenceId }),
        cache: 'no-store',
      });
      const eligJson = await readJson(elig);
      if (!activeRef.current) return;
      const eligRow = eligJson.ok ? (unwrapRow(eligJson.body) as RawRecord | null) : null;
      const reviewId = eligRow?.review_id != null ? String(eligRow.review_id) : '';
      if (!reviewId) {
        setReview(null);
        return;
      }
      // 2) A linha, pela PK.
      const query = new URLSearchParams({ page: '1', pageSize: '1', 'filter.id': reviewId });
      const res = await fetch(`${RESOURCE_BASE}/reviews?${query.toString()}`, {
        cache: 'no-store',
      });
      const { ok, body } = await readJson(res);
      if (!activeRef.current) return;
      if (!ok) {
        setReview(null);
        return;
      }
      const first = asArray(body?.items)[0] ?? null;
      const parsed = first ? coerceReview(first, currentUserId) : null;
      // O id veio da elegibilidade (id_customer = sessão) → a linha é minha.
      setReview(parsed ? { ...parsed, isMine: true } : null);
    } catch {
      if (activeRef.current) setReview(null);
    } finally {
      if (activeRef.current) setLoading(false);
    }
  }, [currentUserId, domain, referenceId]);

  useEffect(() => {
    activeRef.current = true;
    void reload();
    return () => {
      activeRef.current = false;
    };
  }, [reload]);

  return { review, loading, reload };
}

// ---------------------------------------------------------------------------
// useReviewEligibility — "posso avaliar? já avaliei?" (fn_review_eligibility)
// ---------------------------------------------------------------------------

export type ReviewEligibility = {
  canReview: boolean;
  reviewed: boolean;
  reviewId: string | null;
  rating: number | null;
};

/**
 * Pergunta ao banco se o usuário logado pode avaliar `(domain, referenceId)` — a regra é a do
 * validador do domínio (`review_domain`), a mesma que `fn_review_create` aplica. A tela só mostra
 * o botão "Avaliar" quando `canReview`; `reviewed` mostra o "Obrigado por avaliar".
 */
export function useReviewEligibility(domain: string, referenceId: string) {
  const { user } = useAuth();
  const currentUserId = user?.user_id ?? null;
  const [data, setData] = useState<ReviewEligibility | null>(null);
  const [loading, setLoading] = useState(true);
  const activeRef = useRef(true);

  const reload = useCallback(async () => {
    if (!currentUserId || !domain || !referenceId) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${RESOURCE_BASE}/fn_review_eligibility`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_domain: domain, p_reference_id: referenceId }),
        cache: 'no-store',
      });
      const { ok, body } = await readJson(res);
      if (!activeRef.current) return;
      if (!ok || !body) {
        setData(null);
        return;
      }
      const raw = unwrapRow(body) as RawRecord | null;
      setData({
        canReview: Boolean(raw?.can_review),
        reviewed: Boolean(raw?.reviewed),
        reviewId: raw?.review_id != null ? String(raw.review_id) : null,
        rating: raw?.rating != null ? Number(raw.rating) : null,
      });
    } catch {
      if (activeRef.current) setData(null);
    } finally {
      if (activeRef.current) setLoading(false);
    }
  }, [currentUserId, domain, referenceId]);

  useEffect(() => {
    activeRef.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
    return () => {
      activeRef.current = false;
    };
  }, [reload]);

  return { data, loading, reload };
}

// ---------------------------------------------------------------------------
// Imperative writes (RPC-backed)
// ---------------------------------------------------------------------------

const SAVE_FALLBACK = 'Não deu para salvar sua avaliação agora. Tente de novo em instantes.';

function unwrapRow(body: RawRecord | null): unknown {
  if (!body) return null;
  return body.item ?? body.data ?? body.payload ?? body.result ?? body;
}

export async function submitReview(input: SubmitReviewInput): Promise<ReviewView> {
  const comment = input.comment?.trim() ? input.comment.trim() : null;

  if (input.existingReviewId) {
    const res = await fetch(`${RESOURCE_BASE}/reviews/${input.existingReviewId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: input.rating, comment }),
    });
    const { ok, body } = await readJson(res);
    if (!ok) throw new Error(messageFrom(body, 'Não foi possível atualizar sua avaliação.'));
    const parsed = coerceReview(unwrapRow(body), null);
    if (!parsed) throw new Error('Resposta inválida ao atualizar a avaliação.');
    return { ...parsed, isMine: true };
  }

  const res = await fetch(`${RESOURCE_BASE}/fn_review_create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_domain: input.domain,
      p_reference_id: input.referenceId,
      p_rating: input.rating,
      p_comment: comment,
      p_tag_ids: (input.tagIds ?? []).map((id) => Number(id)).filter((n) => Number.isFinite(n)),
    }),
  });
  const { ok, body } = await readJson(res);
  if (!ok) {
    // 4xx: a recusa do banco já vem em português ("Só quem contratou…", "Você já avaliou…").
    // 5xx / rede: nada de mensagem técnica na tela.
    if (res.status >= 500) throw new Error(SAVE_FALLBACK);
    throw new Error(messageFrom(body, SAVE_FALLBACK));
  }
  const parsed = coerceReview(unwrapRow(body), null);
  if (!parsed) throw new Error(SAVE_FALLBACK);
  return { ...parsed, isMine: true };
}

export async function requestModeration(reviewId: string, reason: string): Promise<void> {
  const res = await fetch(`${RESOURCE_BASE}/fn_review_moderation_request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_review_id: Number(reviewId), p_reason: reason.trim() }),
  });
  if (!res.ok) {
    const { body } = await readJson(res);
    const fallback =
      res.status === 403
        ? 'Apenas o dono do anúncio pode solicitar revisão.'
        : 'Não foi possível enviar a solicitação de revisão.';
    throw new Error(messageFrom(body, fallback));
  }
}

export async function moderateReview(args: ModerateReviewArgs): Promise<ReviewView> {
  const res = await fetch(`${RESOURCE_BASE}/fn_review_moderate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_review_id: Number(args.reviewId),
      p_to_status: args.toStatus,
      p_note: args.note?.trim() ? args.note.trim() : null,
      p_soft_delete: args.softDelete ?? null,
      p_request_id: args.requestId ? Number(args.requestId) : null,
    }),
  });
  const { ok, body } = await readJson(res);
  if (!ok) throw new Error(messageFrom(body, 'Não foi possível moderar a avaliação.'));
  const parsed = coerceReview(unwrapRow(body), null);
  if (!parsed) throw new Error('Resposta inválida ao moderar a avaliação.');
  return parsed;
}
