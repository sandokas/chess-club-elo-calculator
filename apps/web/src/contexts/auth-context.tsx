import { ApiError, apiBaseUrl, fetchJson, postJson } from "../lib/http.js";
import { toast } from "../hooks/use-toast.js";
import React, { createContext, useContext, useState, useEffect, useCallback } from "react";

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string;
  memberships: Membership[];
}

export interface Membership {
  clubId: string;
  clubName: string;
  role: "owner" | "admin" | "organizer" | "member";
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: () => void;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
  hasRole: (clubId: string, role: string[]) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const checkAuth = useCallback(async () => {
    try {
      const data = await fetchJson<{ user: User }>("/auth/me");
      setUser(data.user);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        toast({ title: "Unable to check your session", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
      }
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const login = useCallback(() => {
    const webBaseUrl = import.meta.env.VITE_WEB_BASE_URL ?? window.location.origin;
    window.location.href = `${webBaseUrl}${apiBaseUrl}/auth/google/start`;
  }, []);

  const logout = useCallback(async () => {
    try {
      await postJson("/auth/logout");
      setUser(null);
      window.location.href = "/";
    } catch (error) {
      toast({ title: "Unable to sign out", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    }
  }, []);

  const hasRole = useCallback((clubId: string, roles: string[]) => {
    if (!user) return false;
    const membership = user.memberships.find(m => m.clubId === clubId);
    return membership ? roles.includes(membership.role) : false;
  }, [user]);

  const value: AuthContextType = {
    user,
    isLoading,
    isAuthenticated: !!user,
    login,
    logout,
    checkAuth,
    hasRole
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
