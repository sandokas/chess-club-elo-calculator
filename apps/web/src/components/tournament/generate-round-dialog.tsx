import { usesManualPairings } from "../../lib/schemas";
import { useTournamentPlayers } from "../../lib/hooks/use-tournaments";
import { useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { useToast } from "../../hooks/use-toast";
import type { Tournament } from "../../lib/types.js";
import { nextRoundStart, roundStartWithOffset } from "../../lib/date-utils.js";
import { apiBaseUrl } from "../../lib/http.js";

interface GenerateRoundDialogProps {
  tournament: Partial<Tournament>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  matches: Parameters<typeof nextRoundStart>[1];
  onGenerated: (roundNumber: number) => void;
}

export function GenerateRoundDialog(props: GenerateRoundDialogProps) {
  return props.open ? <RoundForm {...props} /> : null;
}

function RoundForm({ tournament, matches, open, onOpenChange, onGenerated }: GenerateRoundDialogProps) {
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fixedManual = usesManualPairings(tournament);
  const [manual, setManual] = useState(fixedManual);
  const [date, setDate] = useState(() => nextRoundStart(tournament.startsOn, matches));
  const [boards, setBoards] = useState([["", ""]]);
  const roster = useTournamentPlayers(manual ? tournament.id : undefined);
  const players: { playerId: string; displayName: string }[] = roster.data?.players ?? [];
  const selected = new Set(boards.flat());
  const incomplete = manual && (!date || boards.some(board => board.includes("")) || !players.length);

  const onSubmit = async () => {
    setIsSubmitting(true);
    try {
      const bodyData = {
        startsOn: manual ? roundStartWithOffset(date) : new Date().toISOString(),
        pairings: manual ? boards.map(([whitePlayerId, black]) => ({
          whitePlayerId, blackPlayerId: black === "bye" ? null : black
        })) : undefined,
      };

      const response = await fetch(`${apiBaseUrl}/tournaments/${tournament.id}/rounds`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyData),
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: "Unknown error" }));
        throw new Error(error.message || `API responded with ${response.status}`);
      }

      const { round } = await response.json();

      // If tournament is in draft status, set it to active
      if (tournament.status === "draft") {
        const updateResponse = await fetch(`${apiBaseUrl}/tournaments/${tournament.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "active" }),
        });
        if (!updateResponse.ok) {
          const error = await updateResponse.json().catch(() => ({ message: "Unknown error" }));
          throw new Error(error.message || `Failed to update tournament status`);
        }
      }

      toast({
        title: "Round generated",
        description: "New round pairings have been generated successfully.",
      });
      onOpenChange(false);
      onGenerated(round.number);
    } catch (error) {
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to generate round",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const pairingMethodText = tournament.pairingMethod === "seeded_by_rating" 
    ? "Seeded by Rating" 
    : tournament.pairingMethod === "random" ? "Random" : "Default";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Generate Round Pairings</DialogTitle>
          <DialogDescription>
            {tournament.name} · {manual ? "Enter the boards as played, then record results in the round." : pairingMethodText}
          </DialogDescription>
        </DialogHeader>
        {!fixedManual && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={manual} onChange={event => setManual(event.target.checked)} />
            Choose pairings manually for this round
          </label>
        )}
        {manual && (
          <fieldset disabled={isSubmitting} className="min-w-0 space-y-3 text-sm">
            <label className="flex flex-col gap-1">
              Round start (local time)
              <input className="rounded border bg-background p-2" type="datetime-local" value={date}
                onChange={event => setDate(event.target.value)} />
            </label>
            {roster.isError && <p role="alert">Could not load the roster.</p>}
            {boards.map((board, index) => (
              <div key={index} className="flex items-center gap-2">
                <span>{index + 1}.</span>
                {board.map((value, side) => {
                  const color = side === 0 ? "White" : "Black";
                  return (
                    <select key={color} value={value} aria-label={`Board ${index + 1} ${color}`}
                      className="min-w-0 flex-1 rounded border bg-background p-2"
                      onChange={event => {
                        const next = boards.map(row => [...row]);
                        next[index]![side] = event.target.value;
                        setBoards(next);
                      }}>
                      <option value="">{color}</option>
                      {side === 1 && <option value="bye">Bye (+1)</option>}
                      {players.map(player => (
                        <option key={player.playerId} value={player.playerId}
                          disabled={value !== player.playerId && selected.has(player.playerId)}>
                          {player.displayName}
                        </option>
                      ))}
                    </select>
                  );
                })}
                {boards.length > 1 && (
                  <Button variant="ghost" size="sm" aria-label={`Remove board ${index + 1}`}
                    onClick={() => setBoards(boards.filter((_, i) => i !== index))}>×</Button>
                )}
              </div>
            ))}
            <Button variant="outline" size="sm" disabled={incomplete || players.every(p => selected.has(p.playerId))}
              onClick={() => setBoards([...boards, ["", ""]])}>Add board</Button>
            <p className="text-muted-foreground">
              Unassigned players sit out this round without points.
            </p>
          </fieldset>
        )}
        <div className="py-4">
          <p className="text-sm text-muted-foreground">
            Once pairings are generated, the tournament status will change to "active" and you cannot add or remove players.
          </p>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button type="button" onClick={onSubmit} disabled={isSubmitting || incomplete}>
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Generating...
              </>
            ) : (
              manual ? "Save pairings" : "Generate Round"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
