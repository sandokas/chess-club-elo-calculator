import { createContext, useContext, useState } from 'react';
import { useClubs } from '../lib/hooks/use-clubs.js';
import { useAuth } from './auth-context.js';
import type { Club } from '../lib/types.js';

type ClubContextValue = {
  club: Club | null;
  clubs: Club[];
  isLoading: boolean;
  error: string | null;
  selectedClubId: string | null;
  createClubDialogOpen: boolean;
  setSelectedClubId: (clubId: string) => void;
  setCreateClubDialogOpen: (open: boolean) => void;
};

const ClubContext = createContext<ClubContextValue | null>(null);

export function ClubProvider({ children }: { children: React.ReactNode }) {
  const { user, isLoading: isAuthLoading } = useAuth();
  const clubsQuery = useClubs(!!user && !isAuthLoading);
  const clubs: Club[] = user ? clubsQuery.data?.clubs ?? [] : [];
  const [preferredClubId, setPreferredClubId] = useState(() => localStorage.getItem('selectedClubId'));
  const [createClubDialogOpen, setCreateClubDialogOpen] = useState(false);
  const isLoading = isAuthLoading || (!!user && clubsQuery.isLoading);
  const error = user && clubsQuery.error
    ? clubsQuery.error instanceof Error ? clubsQuery.error.message : 'Failed to load clubs'
    : null;

  const club = clubs.find(c => c.id === preferredClubId) ?? clubs[0] ?? null;
  const selectedClubId = club?.id ?? null;

  const handleSetSelectedClubId = (clubId: string) => {
    setPreferredClubId(clubId);
    localStorage.setItem('selectedClubId', clubId);
  };

  const handleSetCreateClubDialogOpen = (open: boolean) => {
    setCreateClubDialogOpen(open);
  };

  const value: ClubContextValue = {
    club,
    clubs,
    isLoading,
    error,
    selectedClubId,
    createClubDialogOpen,
    setSelectedClubId: handleSetSelectedClubId,
    setCreateClubDialogOpen: handleSetCreateClubDialogOpen
  };

  return (
    <ClubContext.Provider value={value}>
      {children}
    </ClubContext.Provider>
  );
}

export function useClub() {
  const context = useContext(ClubContext);
  if (!context) throw new Error('useClub must be used within ClubProvider');
  return context;
}
