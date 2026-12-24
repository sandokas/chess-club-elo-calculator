import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { fetchJson, postJson, putJson, deleteJson } from "../http.js";
import type { TournamentsListData } from "../types.js";

type TournamentListOptions = {
  page?: number;
  limit: number;
  sortBy?: string;
  sortOrder?: string;
  name?: string;
  status?: string;
};

export function loadClubTournaments(clubId: string, options: TournamentListOptions, signal: AbortSignal) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  return fetchJson<TournamentsListData>(`/clubs/${clubId}/tournaments?${params}`, signal);
}

export function useClubTournaments(clubId: string | undefined, options: TournamentListOptions) {
  return useQuery({
    queryKey: ["clubs", clubId, "tournaments", options],
    queryFn: ({ signal }) => loadClubTournaments(clubId!, options, signal),
    enabled: !!clubId,
  });
}

export function useTournament(tournamentId: string | undefined) {
  return useQuery({
    queryKey: ["tournaments", tournamentId],
    queryFn: ({ signal }) => loadTournamentDetail(tournamentId!, signal),
    enabled: !!tournamentId,
  });
}

export function loadTournamentDetail(tournamentId: string, signal?: AbortSignal) {
  return fetchJson<{ tournament: any; matches: any[]; standings: any[]; tournamentPlayers: any[] }>(`/tournaments/${tournamentId}`, signal);
}

export function useCreateTournament(clubId: string) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: (data: { name: string; startsOn?: string; format?: string; totalRounds?: number; pairingMethod?: string }) =>
      postJson<{ tournament: any }>(`/clubs/${clubId}/tournaments`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["clubs", clubId, "tournaments"] });
    },
  });
}

export function useUpdateTournament(tournamentId: string) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: (data: { name?: string; startsOn?: string; status?: string; totalRounds?: number | null; pairingMethod?: string }) =>
      putJson<{ tournament: any }>(`/tournaments/${tournamentId}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId] });
      queryClient.invalidateQueries({ queryKey: ["clubs"] });
    },
  });
}

export function useDeleteTournament() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: (tournamentId: string) => deleteJson(`/tournaments/${tournamentId}`),
    onSuccess: (_, tournamentId) => {
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId] });
      queryClient.invalidateQueries({ queryKey: ["clubs"] });
    },
  });
}

export function useTournamentPlayers(tournamentId: string | undefined) {
  return useQuery({
    queryKey: ["tournaments", tournamentId, "players"],
    queryFn: ({ signal }) => fetchJson<{ players: any[] }>(`/tournaments/${tournamentId}/players`, signal),
    enabled: !!tournamentId,
  });
}

export function useAddTournamentPlayer(tournamentId: string) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: (data: { playerId: string }) =>
      postJson<{ tournamentPlayer: any }>(`/tournaments/${tournamentId}/players`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId, "players"] });
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId] });
    },
  });
}

export function useCreateTournamentPlayer(tournamentId: string) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: (data: { displayName: string }) =>
      postJson<{ tournamentPlayer: any }>(`/tournaments/${tournamentId}/players/new`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId, "players"] });
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId] });
      queryClient.invalidateQueries({ queryKey: ["clubs"] });
    },
  });
}

export function useRemoveTournamentPlayer() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: ({ tournamentId, playerId }: { tournamentId: string; playerId: string }) =>
      deleteJson(`/tournaments/${tournamentId}/players/${playerId}`),
    onSuccess: (_, { tournamentId }) => {
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId, "players"] });
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId] });
    },
  });
}

export function useMarkPlayerDropout() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: ({ tournamentId, playerId, droppedOutRound }: { tournamentId: string; playerId: string; droppedOutRound: number }) =>
      putJson<{ tournamentPlayer: any }>(`/tournaments/${tournamentId}/players/${playerId}/dropout`, { droppedOutRound }),
    onSuccess: (_, { tournamentId }) => {
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId, "players"] });
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId, "standings"] });
    },
  });
}

export function loadTournamentRounds(tournamentId: string, signal?: AbortSignal) {
  return fetchJson<{ rounds: { id: string; number: number }[] }>(`/tournaments/${tournamentId}/rounds`, signal);
}

export function useTournamentRounds(tournamentId: string | undefined) {
  return useQuery({
    queryKey: ["tournaments", tournamentId, "rounds"],
    queryFn: ({ signal }) => loadTournamentRounds(tournamentId!, signal),
    enabled: !!tournamentId,
  });
}

export function useCreateTournamentRound(tournamentId: string) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: (data: { startsOn?: string; pairings?: { whitePlayerId: string; blackPlayerId: string | null }[] }) =>
      postJson<{ round: any }>(`/tournaments/${tournamentId}/rounds`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId, "rounds"] });
      queryClient.invalidateQueries({ queryKey: ["tournaments", tournamentId] });
    },
  });
}

function useInvalidateMatchData() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["tournaments"] });
    queryClient.invalidateQueries({ queryKey: ["rounds"] });
    queryClient.invalidateQueries({ queryKey: ["clubs"] });
    queryClient.invalidateQueries({ queryKey: ["players"] });
  };
}

export function useUpdateRoundStartsOn(roundId: string) {
  const invalidateMatchData = useInvalidateMatchData();

  return useMutation({
    mutationFn: (data: { startsOn: string }) =>
      putJson<{ round: any }>(`/rounds/${roundId}/starts-on`, data),
    onSuccess: invalidateMatchData,
  });
}

export function useDeleteRound() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: (roundId: string) => deleteJson(`/rounds/${roundId}`),
    onSuccess: (_, roundId) => {
      queryClient.invalidateQueries({ queryKey: ["rounds"] });
      queryClient.invalidateQueries({ queryKey: ["tournaments"] });
    },
  });
}

export function useRoundMatches(roundId: string | undefined) {
  return useQuery({
    queryKey: ["rounds", roundId, "matches"],
    queryFn: ({ signal }) => fetchJson<{ matches: any[] }>(`/rounds/${roundId}/matches`, signal),
    enabled: !!roundId,
  });
}

export function useUpdateMatchResult() {
  const invalidateMatchData = useInvalidateMatchData();

  return useMutation({
    mutationFn: ({ matchId, result }: { matchId: string; result: number | null }) =>
      putJson<{ match: any }>(`/matches/${matchId}/result`, { result }),
    onSuccess: invalidateMatchData,
  });
}

export function useTournamentStandings(tournamentId: string | undefined) {
  return useQuery({
    queryKey: ["tournaments", tournamentId, "standings"],
    queryFn: ({ signal }) => fetchJson<{ standings: any[] }>(`/tournaments/${tournamentId}/standings`, signal),
    enabled: !!tournamentId,
  });
}
