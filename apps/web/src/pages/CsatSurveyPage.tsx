import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2, Star } from "lucide-react";
import { serviceDeskApi } from "../lib/serviceDeskApi";
import { Button } from "../components/ui/Button";
import { cn } from "../lib/utils";

export function CsatSurveyPage() {
  const { token = "" } = useParams();
  const [info, setInfo] = useState<{
    identifier: string;
    title: string;
    project_name: string;
    rating?: number | null;
    feedback?: string | null;
    submitted_at?: string | null;
  } | null>(null);
  const [rating, setRating] = useState(5);
  const [feedback, setFeedback] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    serviceDeskApi.csat
      .getPublic(token)
      .then((res) => {
        setInfo(res);
        if (res.rating) {
          setRating(res.rating);
          setFeedback(res.feedback ?? "");
          setSubmitted(Boolean(res.submitted_at));
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Survey not found"));
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await serviceDeskApi.csat.submitPublic(token, {
        rating,
        feedback: feedback.trim() || undefined,
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save rating");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-sm">
        {error ? (
          <p role="alert" className="text-center text-sm text-destructive">{error}</p>
        ) : !info ? (
          <p className="text-center text-sm text-muted-foreground">Loading survey…</p>
        ) : submitted ? (
          <div className="space-y-2 py-4 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
            <h1 className="text-lg font-semibold text-foreground">Thank you for your feedback!</h1>
            <p className="text-sm text-muted-foreground">
              Your {rating}/5 rating for {info.identifier} has been recorded.
            </p>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">{info.project_name}</p>
              <h1 className="text-lg font-bold text-foreground">How was our support?</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                <span className="font-mono font-semibold text-foreground">{info.identifier}</span> · {info.title}
              </p>
            </div>
            <div className="flex justify-center gap-2 py-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  type="button"
                  key={star}
                  aria-label={`Rate ${star} out of 5`}
                  onClick={() => setRating(star)}
                  className={cn(
                    "rounded-lg p-2 transition-colors",
                    star <= rating ? "text-amber-500" : "text-muted-foreground/40 hover:text-amber-400",
                  )}
                >
                  <Star className="h-8 w-8 fill-current" />
                </button>
              ))}
            </div>
            <div>
              <label htmlFor="csat-feedback" className="mb-1 block text-xs font-medium text-muted-foreground">
                Additional comments (optional)
              </label>
              <textarea
                id="csat-feedback"
                rows={3}
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Tell us what went well or how we can improve…"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" className="w-full" isLoading={busy}>
              Submit Rating
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
