import {
  tmdbImageUrl,
  type TmdbReview,
  type TmdbWatchProvider,
  type TmdbWatchProviders,
} from './tmdb';

export type TmdbReviewView = {
  author: string;
  username: string | null;
  avatarUrl: string | null;
  rating: number;
  content: string;
  createdAt: string;
  url: string;
};

export type WatchProviderView = {
  id: number;
  name: string;
  logoUrl: string | null;
};

/** Onde assistir num país. `stream` é assinatura. */
export type WatchOfferView = {
  region: string;
  link: string | null;
  stream: WatchProviderView[];
  rent: WatchProviderView[];
  buy: WatchProviderView[];
};

/** As resenhas com nota de autor, as mais altas primeiro. Sem nota fica de fora. */
export function topTmdbReviews(reviews: TmdbReview[] | undefined, limit = 3): TmdbReviewView[] {
  return (reviews ?? [])
    .filter((review) => typeof review.author_details?.rating === 'number')
    .sort((a, b) => (b.author_details?.rating ?? 0) - (a.author_details?.rating ?? 0))
    .slice(0, limit)
    .map((review) => ({
      author: review.author_details?.name?.trim() || review.author?.trim() || review.author_details?.username || 'TMDB',
      username: review.author_details?.username ?? null,
      avatarUrl: avatarUrl(review.author_details?.avatar_path),
      rating: review.author_details!.rating as number,
      content: review.content ?? '',
      createdAt: review.created_at ?? '',
      url: review.url ?? '',
    }));
}

/** Disponibilidade do título. O TMDB entrega a série inteira, não cada temporada. */
export function watchOffer(payload: TmdbWatchProviders | undefined, region = 'BR'): WatchOfferView | null {
  const offer = payload?.results?.[region];
  if (!offer) return null;
  return {
    region,
    link: offer.link ?? null,
    stream: providers(offer.flatrate),
    rent: providers(offer.rent),
    buy: providers(offer.buy),
  };
}

function providers(list: TmdbWatchProvider[] | undefined): WatchProviderView[] {
  return [...(list ?? [])]
    .sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))
    .map((provider) => ({
      id: provider.provider_id,
      name: provider.provider_name,
      logoUrl: tmdbImageUrl(provider.logo_path, 'w185'),
    }));
}

function avatarUrl(path: string | null | undefined) {
  if (!path) return null;
  if (path.startsWith('/http://') || path.startsWith('/https://')) return path.slice(1);
  return tmdbImageUrl(path, 'w185');
}
