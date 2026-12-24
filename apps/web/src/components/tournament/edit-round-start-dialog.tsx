import { localDateTime, roundStartWithOffset } from "../../lib/date-utils";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Calendar } from "lucide-react";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { useToast } from "../../hooks/use-toast";
import { useUpdateRoundStartsOn } from "../../lib/hooks/use-tournaments.js";

const roundStartSchema = z.object({
  startsOn: z.string().min(1, "Start date and time is required"),
});

type RoundStartInput = z.infer<typeof roundStartSchema>;

interface EditRoundStartDialogProps {
  roundNumber: number;
  roundId: string;
  currentStart: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

export function EditRoundStartDialog({
  roundNumber,
  roundId,
  currentStart,
  open,
  onOpenChange,
  onSaved,
}: EditRoundStartDialogProps) {
  const { toast } = useToast();
  const updateStart = useUpdateRoundStartsOn(roundId);
  const form = useForm<RoundStartInput>({
    resolver: zodResolver(roundStartSchema),
    defaultValues: {
      startsOn: currentStart ? localDateTime(currentStart) : "",
    },
  });

  const onSubmit = async (data: RoundStartInput) => {
    try {
      await updateStart.mutateAsync({ startsOn: roundStartWithOffset(data.startsOn) });
      onOpenChange(false);
      onSaved();
    } catch (error) {
      console.error("Failed to update round start:", error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to update round start time",
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Edit Round {roundNumber} Start</DialogTitle>
          <DialogDescription>
            The date applies to every game in this round. If a rated game changes date,
            club ratings will be recalculated.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)}>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="startsOn">Start Date & Time</Label>
              <div className="relative">
                <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="startsOn"
                  type="datetime-local"
                  {...form.register("startsOn")}
                  className="pl-9"
                />
              </div>
              {form.formState.errors.startsOn && (
                <p className="text-sm text-destructive">{form.formState.errors.startsOn.message}</p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
