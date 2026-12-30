import { useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useActiveAccount } from "thirdweb/react";
import { Eye, EyeOff, Copy, QrCode, Check, ArrowUpRight, Palette } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { formatPurpose, usePurposeBalance } from "@/hooks/usePurposeBalance";
import { toast } from "sonner";
import popLogo from "@/assets/pop-logo.png";
import { useCardTheme } from "@/context/CardThemeContext";

interface Props {
  address: string;
  onShowQR?: () => void;
}

type Variant = "obsidian" | "aurora" | "signal";

const VARIANTS: { id: Variant; label: string; strap: string }[] = [
  { id: "obsidian", label: "OBSIDIAN", strap: "Brushed carbon" },
  { id: "aurora", label: "AURORA", strap: "Prismatic glass" },
  { id: "signal", label: "SIGNAL", strap: "Acid edition" },
];

function variantStyles(variant: Variant) {
  return {
    shell: {
      obsidian: "purpose-material purpose-material--obsidian",
      aurora: "purpose-material purpose-material--aurora",
      signal: "purpose-material purpose-material--signal",
    }[variant],
    sub: "purpose-card-muted",
    halo: "purpose-card-halo",
    qrFrame: "purpose-qr-frame",
  };
}

function formatAddress(address: string, showFull: boolean) {
  if (!address) return "•••• •••• •••• ----";
  return showFull ? address : `•••• •••• •••• ${address.slice(-4).toUpperCase()}`;
}

export function PurposeCard({ address, onShowQR }: Props) {
  const account = useActiveAccount();
  const { data: balance, isLoading } = usePurposeBalance(address);
  const { theme: variant, setTheme: setVariant } = useCardTheme();
  const [showFull, setShowFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const [displayName, setDisplayName] = useState<string>("");
  const [qrOpen, setQrOpen] = useState(false);
  const [designOpen, setDesignOpen] = useState(false);
  const [qrPayload, setQrPayload] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, glareX: 50, glareY: 50 });

  const activeVariant = variantStyles(variant);

  useEffect(() => {
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      const { data } = await supabase
        .from("profiles")
        .select("display_name,username")
        .eq("id", auth.user.id)
        .maybeSingle();
      const name = (data?.display_name || data?.username || "").trim();
      if (name) setDisplayName(name);
    })();
  }, [address]);

  useEffect(() => {
    if (!qrOpen) {
      setQrPayload(null);
      setQrError(null);
      setSigning(false);
    }
  }, [qrOpen]);

  const cardholder = useMemo(
    () => (displayName || "MEMBER").toUpperCase(),
    [displayName],
  );

  function onPointerMove(e: React.PointerEvent) {
    const el = cardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    setTilt({
      rx: (0.5 - y) * 12,
      ry: (x - 0.5) * 16,
      glareX: x * 100,
      glareY: y * 100,
    });
  }

  function onPointerLeave() {
    setTilt({ rx: 0, ry: 0, glareX: 50, glareY: 50 });
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      toast.success("Address copied");
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Copy failed");
    }
  }

  async function openRedeemQR() {
    if (!account || signing) return;
    setQrOpen(true);
    setSigning(true);
    setQrError(null);

    const expiresAt = Date.now() + 5 * 60 * 1000;
    const message = `pop-redeem:${account.address}:${expiresAt}`;
    const basePayload = {
      wallet: account.address,
      expires_at: expiresAt,
    };

    try {
      const signature = await account.signMessage({ message });
      setQrPayload(JSON.stringify({ ...basePayload, signature }));
      onShowQR?.();
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to generate QR";
      setQrError(/reject|denied|cancel/i.test(msg) ? "Signature cancelled." : msg);
    } finally {
      setSigning(false);
    }
  }

  return (
    <>
      <div className="mx-auto w-full max-w-md space-y-5">
        <div className="purpose-card-stage" style={{ perspective: "1400px" }}>
          <div
            ref={cardRef}
            onPointerMove={onPointerMove}
            onPointerLeave={onPointerLeave}
            className="purpose-card-tilt relative aspect-[1.586/1] w-full transition-transform duration-300 ease-out motion-reduce:transform-none motion-reduce:transition-none"
            style={{
              transformStyle: "preserve-3d",
              transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
            }}
          >
            <div
              data-testid="purpose-card"
              className={`purpose-card-face absolute inset-0 overflow-hidden rounded-[24px] sm:rounded-[28px] ${activeVariant.shell}`}
              style={{ "--glare-x": `${tilt.glareX}%`, "--glare-y": `${tilt.glareY}%` } as React.CSSProperties}
            >
              <div className="purpose-card-art" aria-hidden="true">
                <div className="purpose-card-orbit purpose-card-orbit--one" />
                <div className="purpose-card-orbit purpose-card-orbit--two" />
                <div className="purpose-card-orbit purpose-card-orbit--three" />
                <span className="purpose-card-watermark">P</span>
              </div>
              <div className="purpose-card-sheen" aria-hidden="true" />
              <div className="relative flex h-full flex-col justify-between p-5 sm:p-7">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <img src={popLogo} alt="POP" className="purpose-card-logo h-8 w-8 object-contain sm:h-9 sm:w-9" />
                    <span className="font-display text-base tracking-tight sm:text-lg">PURPOSE</span>
                  </div>
                  <span className="purpose-card-muted font-mono text-[9px] uppercase tracking-[0.18em] sm:text-[10px]">{variant}</span>
                </div>
                <div className="min-w-0">
                  <p className="purpose-card-muted mb-2 font-mono text-[9px] uppercase tracking-[0.22em] sm:text-[10px]">Available to spend</p>
                  {isLoading ? (
                    <Skeleton className="h-10 w-36 bg-current/10 sm:h-14" />
                  ) : (
                    <p className="purpose-card-balance flex items-baseline gap-2 font-display text-[clamp(1.8rem,8vw,3.4rem)] leading-none tracking-[-0.06em]">
                      <span className="min-w-0 truncate">{formatPurpose(balance)}</span>
                      <span className="shrink-0 font-mono text-xs tracking-normal sm:text-sm">$P</span>
                    </p>
                  )}
                </div>
                <div className="flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className="mb-1.5 truncate font-display text-xs tracking-wide sm:text-sm">{cardholder}</p>
                    <p className="purpose-card-muted font-mono text-[8px] uppercase tracking-[0.16em] sm:text-[9px]">Proof of Purpose · Base</p>
                  </div>
                  <button
                    onClick={() => setShowFull((s) => !s)}
                    aria-label={showFull ? "Hide address" : "Show address"}
                    aria-expanded={showFull}
                    className="purpose-card-address flex shrink-0 items-center gap-2 rounded-md px-1 py-2 font-mono text-xs tracking-[0.12em] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 sm:text-sm"
                  >
                    <span>•••• {address ? address.slice(-4).toUpperCase() : "----"}</span>
                    {showFull ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {showFull && (
          <div className="rounded-xl border border-border/20 bg-card px-4 py-3">
            <p className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">Your address</p>
            <p className="break-all font-mono text-xs text-foreground">{formatAddress(address, true)}</p>
          </div>
        )}

        <div className="flex items-center gap-2.5">
          <button
            onClick={openRedeemQR}
            disabled={!account || signing}
            className="flex min-h-12 flex-1 items-center justify-between rounded-xl bg-primary px-5 py-3 font-display text-sm text-primary-foreground transition-opacity hover:opacity-85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:opacity-60"
          >
            <span className="flex items-center gap-2"><QrCode className="h-4 w-4" />{signing ? "GENERATING…" : "REDEEM QR"}</span>
            <ArrowUpRight className="h-4 w-4" />
          </button>
          <button
            onClick={copyAddress}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border/20 bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
            aria-label="Copy full address"
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </button>
          <button
            onClick={() => setDesignOpen(true)}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border/20 bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
            aria-label="Change card design"
          >
            <Palette className="h-4 w-4" />
          </button>
        </div>

      </div>

      <Dialog open={designOpen} onOpenChange={setDesignOpen}>
        <DialogContent className="max-w-md border-border bg-card text-card-foreground">
          <DialogHeader className="text-left">
            <DialogTitle className="font-display text-2xl leading-none">CARD DESIGN</DialogTitle>
            <DialogDescription className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
              Pick a finish. Your whole app follows it.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-3" role="group" aria-label="Card designs">
            {VARIANTS.map((item) => (
              <button
                key={item.id}
                onClick={() => setVariant(item.id)}
                aria-label={`Choose ${item.label}`}
                aria-pressed={variant === item.id}
                className="group min-w-0 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
              >
                <div className={`purpose-card-swatch ${variantStyles(item.id).shell} relative aspect-[1.586/1] overflow-hidden rounded-[10px] transition-transform group-hover:-translate-y-1 ${variant === item.id ? "ring-2 ring-primary ring-offset-4 ring-offset-card" : ""}`}>
                  <div className="purpose-card-art" aria-hidden="true"><div className="purpose-card-orbit purpose-card-orbit--one" /><span className="purpose-card-watermark">P</span></div>
                  <div className="relative flex h-full flex-col justify-between p-2.5">
                    <span className="font-display text-[8px] tracking-tight">PURPOSE</span>
                    <div className="flex justify-between"><span className="font-mono text-[8px]">••••</span>{variant === item.id && <Check className="h-3 w-3" />}</div>
                  </div>
                </div>
                <p className="mt-3 font-display text-[10px] text-foreground sm:text-xs">{item.label}</p>
                <p className="mt-1 text-[9px] text-muted-foreground sm:text-[10px]">{item.strap}</p>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="max-w-md border-border bg-card p-0 text-card-foreground overflow-hidden">
          <div className={`relative border-b p-6 ${activeVariant.shell}`}>
            <div className={`pointer-events-none absolute inset-0 ${activeVariant.halo}`} />
            <DialogHeader className="relative pr-10 text-left">
              <DialogTitle className="font-display text-3xl leading-none">REDEEM QR</DialogTitle>
              <DialogDescription className={`mt-2 max-w-[26ch] font-mono text-[11px] uppercase tracking-[0.18em] ${activeVariant.sub}`}>
                Show this code to the vendor terminal for VendorRedemptionV2.
              </DialogDescription>
            </DialogHeader>
          </div>

          <div className="space-y-4 p-6">
            <div className="flex justify-center">
              <div className={`rounded-[24px] border p-3 shadow-[0_18px_50px_-26px_hsl(0_0%_0%/0.8)] ${activeVariant.qrFrame}`}>
                {qrPayload ? (
                  <QRCodeSVG
                    value={qrPayload}
                    size={280}
                    level="L"
                    bgColor="#ffffff"
                    fgColor="#000000"
                    includeMargin
                  />
                ) : signing ? (
                  <Skeleton className="h-[280px] w-[280px] bg-black/10" />
                ) : (
                  <div className="flex h-[280px] w-[280px] items-center justify-center bg-white text-center font-mono text-xs uppercase tracking-[0.18em] text-black/65">
                    Waiting for signature
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2 text-center">
              <p className="font-display text-lg leading-none">{cardholder}</p>
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                {address}
              </p>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                Expires in 5 minutes after generation
              </p>
              {qrError ? (
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-destructive">
                  {qrError}
                </p>
              ) : null}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}