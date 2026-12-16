import { defaultRatingConfig, type RatingConfig } from "./config.js";
import { computeEloChange } from "./elo.js";
import { glicko2Update, inflateRd, type GlickoProfile } from "./glicko2.js";

export type RatingProfile = {
  elo: number;
  glicko: GlickoProfile;
  gamesPlayed: number;
  lastGameDate: string | null;
};

export type MatchRatingAudit = {
  whiteEloBefore: number;
  whiteEloAfter: number;
  blackEloBefore: number | null;
  blackEloAfter: number | null;
  whiteGlickoBefore: GlickoProfile;
  whiteGlickoAfter: GlickoProfile;
  blackGlickoBefore: GlickoProfile | null;
  blackGlickoAfter: GlickoProfile | null;
};

export function defaultRatingProfile(config: RatingConfig = defaultRatingConfig): RatingProfile {
  return {
    elo: config.defaultElo,
    glicko: {
      rating: config.g2DefaultRating,
      rd: config.g2DefaultRd,
      vol: config.g2DefaultVol,
      lastGameDate: null
    },
    gamesPlayed: 0,
    lastGameDate: null
  };
}

function daysBetween(previous: string | null, current: string): number {
  if (!previous) {
    return 0;
  }
  const previousTime = Date.parse(`${previous}T00:00:00.000Z`);
  const currentTime = Date.parse(`${current}T00:00:00.000Z`);
  if (Number.isNaN(previousTime) || Number.isNaN(currentTime)) {
    return 0;
  }
  return Math.max(0, Math.floor((currentTime - previousTime) / 86_400_000));
}

function computeGlickoUpdate(
  player: GlickoProfile,
  opponent: GlickoProfile,
  score: number,
  matchDate: string,
  config: RatingConfig
): GlickoProfile {
  return glicko2Update(player, opponent, score, matchDate, { config });
}

export type RatedMatch = {
  white: RatingProfile;
  black: RatingProfile | null;
  audit: MatchRatingAudit;
};

export function applyRatedMatch(
  white: RatingProfile,
  black: RatingProfile | null,
  result: number,
  matchDate: Date,
  config?: RatingConfig
): RatedMatch {
  // Skip rating calculation for bye matches (black player is null)
  if (black === null) {
    return {
      white: {
        ...white,
        gamesPlayed: white.gamesPlayed,
        lastGameDate: white.lastGameDate
      },
      black: null,
      audit: {
        whiteEloBefore: white.elo,
        whiteEloAfter: white.elo,
        blackEloBefore: null,
        blackEloAfter: null,
        whiteGlickoBefore: white.glicko,
        whiteGlickoAfter: white.glicko,
        blackGlickoBefore: null,
        blackGlickoAfter: null
      }
    };
  }

  const effectiveConfig = config || defaultRatingConfig;

  const [whiteEloAfter, blackEloAfter] = computeEloChange(
    white.elo,
    black.elo,
    white.gamesPlayed,
    black.gamesPlayed,
    result,
    effectiveConfig
  );

  const matchDateStr = matchDate.toISOString().split('T')[0] || '';
  const whiteGlickoAfter = computeGlickoUpdate(white.glicko, black.glicko, result, matchDateStr, effectiveConfig);
  const blackGlickoAfter = computeGlickoUpdate(black.glicko, white.glicko, 1 - result, matchDateStr, effectiveConfig);

  return {
    white: {
      elo: whiteEloAfter,
      glicko: whiteGlickoAfter,
      gamesPlayed: white.gamesPlayed + 1,
      lastGameDate: matchDateStr
    },
    black: {
      elo: blackEloAfter,
      glicko: blackGlickoAfter,
      gamesPlayed: black.gamesPlayed + 1,
      lastGameDate: matchDateStr
    },
    audit: {
      whiteEloBefore: white.elo,
      whiteEloAfter,
      blackEloBefore: black.elo,
      blackEloAfter,
      whiteGlickoBefore: white.glicko,
      whiteGlickoAfter,
      blackGlickoBefore: black.glicko,
      blackGlickoAfter
    }
  };
}
