import { useRecomputeRatings } from "@/lib/hooks/use-clubs";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Loader2, AlertTriangle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

type RecomputeRatingsDialogProps = {
  clubId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function RecomputeRatingsDialog({ clubId, open, onOpenChange }: RecomputeRatingsDialogProps) {
  const { toast } = useToast();
  const { mutateAsync, data: result, reset, isPending: isSubmitting } = useRecomputeRatings();
  const handleRecompute = async () => {
    try {
      const data = await mutateAsync(clubId);

      toast({
        title: "Success",
        description: data.message,
      });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to recompute ratings",
      });
    }
  };

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) {
      reset();
    }
    onOpenChange(newOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Recompute All Ratings</DialogTitle>
          <DialogDescription>
            This will recalculate Elo and Glicko-2 ratings for all players by replaying all completed matches in chronological order.
          </DialogDescription>
        </DialogHeader>
        
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            This operation will overwrite all current rating values. Make sure you have a database backup before proceeding.
          </AlertDescription>
        </Alert>

        {result && (
          <Alert>
            <AlertDescription>
              Players updated: {result.playersUpdated}
            </AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="button" onClick={handleRecompute} disabled={isSubmitting || !!result}>
            {isSubmitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Recomputing...</> : "Recompute Ratings"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
