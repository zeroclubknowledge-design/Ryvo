"use client";
import { WalletAsset3D } from "@/components/wallet-asset-3d";

import { Menu } from "@base-ui/react/menu";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { useSolanaBalances, type SolanaBalances } from "@/components/solana-provider";
import { UniversalPieces } from "@/components/universal-pieces";
import { depositToTreasury, transferLabel, type TransferStage } from "@/lib/merchant-market";
import { cleanAmount, ryvoWallet, toMicro, usdcText, type RyvoWalletState } from "@/lib/ryvo-wallet";
import { credit, money, type DemoState } from "@/lib/demo";
import { SOLANA_NETWORK, USDC_SCALE, shortAddress } from "@/lib/solana-config";

type Activity = DemoState["ledger"][number];

const MOBILE_ADAPTER = "Mobile Wallet Adapter";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dollars = (micro: number) => usd.format(micro / USDC_SCALE);
const tokenAmount = (n: number, digits = 4) => n.toLocaleString("en-US", { maximumFractionDigits: digits });

const noop = () => () => {};
/** Wallets are only discoverable in the browser, so render them after hydration. */
const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

/** Hidden balances persist per browser, like a wallet app's privacy toggle. */
const HIDE_KEY = "ryvo-hide-balances";
const hideListeners = new Set<() => void>();
function useHiddenBalances() {
  const hidden = useSyncExternalStore(
    (fn) => { hideListeners.add(fn); return () => hideListeners.delete(fn); },
    () => { try { return localStorage.getItem(HIDE_KEY) === "1"; } catch { return false; } },
    () => false,
  );
  const toggle = () => {
    try { localStorage.setItem(HIDE_KEY, hidden ? "0" : "1"); } catch { /* storage blocked */ }
    hideListeners.forEach((fn) => fn());
  };
  return [hidden, toggle] as const;
}

export function WalletPage(props: { creditBalance: string; activity: Activity[]; signedIn: boolean; tokenCard?: ReactNode }) {
  return (
<WalletScreen {...props} />
  );
}

type Sheet = "add" | "swap" | "withdraw" | null;

function WalletScreen({ creditBalance, activity, signedIn, tokenCard }: { creditBalance: string; activity: Activity[]; signedIn: boolean; tokenCard?: ReactNode }) {
  const { connected, publicKey } = useWallet();
  const { balances, error, loading, refresh } = useSolanaBalances();
  const [hidden, toggleHidden] = useHiddenBalances();
  const [rw, setRw] = useState<RyvoWalletState | null>(null);
  const [rwError, setRwError] = useState("");
  const [revision, setRevision] = useState(0);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [notice, setNotice] = useState("");
  const receiveRef = useRef<HTMLDialogElement>(null);
  // Close the receive dialog if this page unmounts or is hidden in the background.
  useEffect(() => { const d = receiveRef.current; return () => d?.close(); }, []);
  const mask = (value: string) => (hidden ? "••••" : value);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    ryvoWallet<RyvoWalletState>("state").then((s) => { if (active) { setRw(s); setRwError(""); } }).catch((e: Error) => { if (active) setRwError(e.message); });
    return () => { active = false; };
  }, [signedIn, revision]);
  const changed = (message: string) => { setNotice(message); setSheet(null); setRevision((v) => v + 1); refresh(); };
  const pending = rw?.withdrawals.filter((w) => w.status === "queued") ?? [];

  return (
    <div className="wl">
      <RyvoWalletCard signedIn={signedIn} rw={rw} rwError={rwError} balances={balances} phantomError={error} loading={loading} refresh={refresh}
        hidden={hidden} onToggleHidden={toggleHidden} onSheet={setSheet} onReceive={() => receiveRef.current?.showModal()} />
      {notice && <p className="rw-notice" role="status">{notice}</p>}
      {pending.length > 0 && (
        <section className="rw-pending" aria-label="Withdrawals on the way">
          {pending.map((w) => <p key={w.id}><b>{mask(`${usdcText(w.amountMicro)} USDC`)}</b> on its way to {shortAddress(w.wallet)} · requested {new Date(w.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>)}
        </section>
      )}

      <section className="wl-section" aria-labelledby="wl-assets-title">
        <div className="wl-section-head">
          <h2 id="wl-assets-title">Your assets</h2>
          <p>Your RYVO Wallet, RYVO Credit and what’s in your Phantom wallet.</p>
        </div>
        <div className="wl-rows">
          <AssetRow glyph={<WalletAsset3D kind="wallet"/>} name="RYVO Wallet" detail="USDC held by Ryvo · no network fees"
            value={rw ? mask(dollars(rw.availableMicro)) : signedIn && !rwError ? <Skeleton /> : "—"} />
          <AssetRow glyph={<WalletAsset3D kind="credit"/>} name="RYVO Credit" detail="Game credit for draws and listings" value={mask(`${creditBalance} r/`)} />
          {connected && (
            <>
              <AssetRow glyph={<UsdcGlyph />} name="USD Coin · Phantom"
                detail={balances ? mask(`${tokenAmount(balances.usdcMicro / USDC_SCALE, 2)} USDC`) : "USDC"}
                value={balances ? mask(dollars(balances.usdcMicro)) : loading ? <Skeleton /> : "—"} />
              <AssetRow glyph={<SolGlyph />} name="Solana · Phantom"
                detail={balances ? mask(`${tokenAmount(balances.sol)} SOL`) : "SOL"}
                value={balances ? (balances.solUsd === null ? mask(`${tokenAmount(balances.sol)} SOL`) : mask(usd.format(balances.sol * balances.solUsd))) : loading ? <Skeleton /> : "—"} />
            </>
          )}
        </div>
      </section>

      <UniversalPieces signedIn={signedIn} />

      {tokenCard}

      <section className="wl-section wl-activity-section" aria-labelledby="wl-activity-title">
        <div className="wl-section-head"><h2 id="wl-activity-title">Activity</h2></div>
        {activity.length || rw?.activity.length ? (
          <div className="wl-rows">
            {rw?.activity.map((e) => (
              <div className="wl-row wl-activity" key={`u-${e.id}`}>
                <span className={`wl-tile ${e.amountMicro < 0 ? "tone-neutral" : "tone-green"}`} aria-hidden="true">{e.amountMicro < 0 ? <SendGlyph /> : <ReceiveGlyph />}</span>
                <div className="wl-row-copy"><b>{usdcLabel(e.kind, e.amountMicro, e.reference)}</b><span>{new Date(e.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span></div>
                <strong className={e.amountMicro < 0 ? "" : "is-positive"}>{mask(`${e.amountMicro < 0 ? "−" : "+"}${usdcText(Math.abs(e.amountMicro))} USDC`)}</strong>
              </div>
            ))}
            {activity.map((entry) => (
              <div className="wl-row wl-activity" key={entry.id}>
                <span className={`wl-tile ${entry.amount < 0 ? "tone-neutral" : "tone-green"}`} aria-hidden="true">
                  {entry.amount < 0 ? <SendGlyph /> : <ReceiveGlyph />}
                </span>
                <div className="wl-row-copy">
                  <b>{entry.label}</b>
                  <span>{new Date(entry.date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
                </div>
                <strong className={entry.amount < 0 ? "" : "is-positive"}>
                  {mask(`${entry.amount < 0 ? "−" : "+"}${entry.currency === "NGN" ? money(Math.abs(entry.amount)) : credit(Math.abs(entry.amount))}`)}
                </strong>
              </div>
            ))}
          </div>
        ) : (
          <p className="wl-empty-note">Your transactions will appear here.</p>
        )}
      </section>

      {sheet === "add" && <AddSheet balances={balances} onClose={() => setSheet(null)} onDone={(m) => changed(`${usdcText(m)} USDC was added to your RYVO Wallet.`)} />}
      {sheet === "swap" && rw && <SwapSheet rw={rw} onClose={() => setSheet(null)} onDone={(c) => changed(`${c.toLocaleString()} r/ was added to your RYVO Credit.`)} />}
      {sheet === "withdraw" && rw && <WithdrawSheet rw={rw} onClose={() => setSheet(null)} onDone={(m, to) => changed(`${usdcText(m)} USDC is on its way to ${shortAddress(to)}.`)} />}
      {connected && publicKey && <ReceiveDialog ref={receiveRef} address={publicKey.toBase58()} />}
    </div>
  );
}

/** Everything in Phantom valued in USDC: its USDC plus its SOL at the current price (SOL is left out if the price is unavailable). */
const phantomUsdc = (b: SolanaBalances) => b.usdcMicro / USDC_SCALE + (b.solUsd != null ? b.sol * b.solUsd : 0);

const usdcLabel = (kind: string, micro: number, reference = "") =>
  reference.startsWith("prize:") ? `Competition prize · ${placeLabel(Number(reference.split(":").pop()))}` : kind === "deposit" ? "Added from Solana wallet" : kind === "withdraw" ? "Withdrawn to Solana wallet" : kind === "swap" ? "Swapped to RYVO Credit"
  : kind === "transfer" ? (micro < 0 ? "Sent by username" : "Received by username") : kind === "payment" ? "Paid from RYVO Wallet"
  : kind === "refund" ? "Returned to RYVO Wallet" : kind === "cashout" ? "Cashed out with a merchant" : "Earnings";

const placeLabel = (n: number) => !Number.isFinite(n) || n < 1 ? "Winner" : `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"} place`;

/* ---------------------------------------------------------------- RYVO Wallet card */

function RyvoWalletCard({ signedIn, rw, rwError, balances, phantomError, loading, refresh, hidden, onToggleHidden, onSheet, onReceive }: {
  signedIn: boolean; rw: RyvoWalletState | null; rwError: string; balances: SolanaBalances | null; phantomError: string; loading: boolean; refresh: () => void;
  hidden: boolean; onToggleHidden: () => void; onSheet: (s: Sheet) => void; onReceive: () => void;
}) {
  const { disconnect, connected, publicKey } = useWallet();
  const [connecting, setConnecting] = useState(false);
  const address = publicKey?.toBase58() ?? "";
  const total = rw ? usd.format(rw.availableMicro / USDC_SCALE) : "";
  const ready = signedIn && !!rw;

  return (
    <section className="wl-hero rw-card" aria-labelledby="wl-hero-title">
      <div className="wl-hero-top">
        <span className="wl-avatar wl-avatar-brand"><Image src="/ryvo-logo-mark.png" alt="" width={30} height={30} /></span>
        <div className="wl-identity">
          <b id="wl-hero-title">RYVO Wallet</b>
          <span>{rw?.handle ? `@${rw.handle}` : "USDC in Ryvo"}</span>
        </div>
        <span className="wl-network"><i aria-hidden="true" />USDC</span>
      </div>

      <span className="wl-eyebrow">Balance</span>
      <div className="wl-total">
        <strong aria-live="polite" data-size={total.length > 13 ? "s" : total.length > 9 ? "m" : "l"}>
          {!signedIn ? "$—" : hidden ? "$••••" : rw ? total : rwError ? "$—" : <Skeleton wide />}
        </strong>
        <button className="wl-icon-button" onClick={onToggleHidden} aria-pressed={hidden} aria-label={hidden ? "Show balances" : "Hide balances"}>
          {hidden ? <EyeOffGlyph /> : <EyeGlyph />}
        </button>
      </div>
      <p className="wl-total-note">
        {!signedIn ? "Sign in to use your RYVO Wallet." : rwError ? <span className="wl-error" role="alert">{rwError}</span>
          : `Spend, swap and send with no network fee.${rw && rw.credits ? ` ${hidden ? "••••" : rw.credits.toLocaleString()} r/ in RYVO Credit.` : ""}`}
      </p>

      {signedIn ? (
        <div className="rw-actions">
          <button className="rw-action" onClick={() => onSheet("add")} disabled={!ready}><span aria-hidden="true"><ReceiveGlyph /></span>Add</button>
          <Link className="rw-action" href="/wallet/p2p"><span aria-hidden="true"><P2PGlyph /></span>P2P</Link>
          <button className="rw-action" onClick={() => onSheet("swap")} disabled={!ready}><span aria-hidden="true"><SwapGlyph /></span>Swap</button>
          <button className="rw-action" onClick={() => onSheet("withdraw")} disabled={!ready}><span aria-hidden="true"><SendGlyph /></span>Withdraw</button>
        </div>
      ) : (
        <Link className="primary rw-signin" href="/signin?next=/wallet">Sign in</Link>
      )}

      <div className="rw-phantom">
        {connected && publicKey ? (
          <>
            <div className="rw-phantom-copy">
              <span>Phantom · {shortAddress(address)}</span>
              <b>{phantomError ? <button className="rw-retry" onClick={refresh}>Balance unavailable · Retry</button>
                : balances ? (hidden ? "••••" : `${phantomUsdc(balances).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`) : loading ? "Loading…" : "—"}</b>
            </div>
            <Menu.Root>
              <Menu.Trigger className="wl-icon-button" aria-label="Phantom options"><MoreGlyph /></Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="ryvo-select-positioner" align="end" sideOffset={10}>
                  <Menu.Popup className="wl-menu">
                    <Menu.Item className="wl-menu-item" onClick={onReceive}>Receive to Phantom</Menu.Item>
                    <Menu.Item className="wl-menu-item" render={<a href={`https://solscan.io/account/${address}${SOLANA_NETWORK === "devnet" ? "?cluster=devnet" : ""}`} target="_blank" rel="noreferrer" />}>View on Solscan</Menu.Item>
                    <Menu.Item className="wl-menu-item is-danger" onClick={() => void disconnect()}>Disconnect Phantom</Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </>
        ) : connecting ? (
          <div className="rw-phantom-connect"><WalletConnectOptions /></div>
        ) : (
          <>
            <div className="rw-phantom-copy"><span>Phantom</span><b>Connect to add USDC</b></div>
            <button className="pill-link" onClick={() => setConnecting(true)}>Connect</button>
          </>
        )}
      </div>
    </section>
  );
}

function SheetFrame({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);
  return (
    <dialog ref={ref} className="wl-sheet" aria-labelledby="rw-sheet-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="wl-sheet-body rw-sheet">
        <h2 id="rw-sheet-title">{title}</h2>
        {children}
        <form method="dialog"><button className="wl-sheet-secondary">Cancel</button></form>
      </div>
    </dialog>
  );
}

function AmountField({ value, onChange, max, label }: { value: string; onChange: (v: string) => void; max?: number; label: string }) {
  return (
    <label className="rw-amount">{label}
      <span><input inputMode="decimal" autoComplete="off" placeholder="0.00" value={value} onChange={(e) => onChange(cleanAmount(e.target.value))} /><i>USDC</i>
        {max !== undefined && max > 0 && <button type="button" onClick={() => onChange((Math.floor(max / 10_000) / 100).toFixed(2))}>Max</button>}</span>
    </label>
  );
}

function AddSheet({ balances, onClose, onDone }: { balances: SolanaBalances | null; onClose: () => void; onDone: (micro: number) => void }) {
  const { publicKey, signTransaction, sendTransaction, connected } = useWallet();
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState<TransferStage | null>(null);
  const [error, setError] = useState("");
  const micro = toMicro(amount);
  const have = balances?.usdcMicro ?? 0;
  const ok = micro >= 1_000_000 && micro <= have;
  async function add() {
    if (!publicKey || !ok) return;
    setError("");
    try { await depositToTreasury({ kind: "wallet", amountMicro: micro }, { publicKey, signTransaction, sendTransaction }, setStage); onDone(micro); }
    catch (e) { setError(e instanceof Error ? e.message : "The transfer didn’t go through."); }
    finally { setStage(null); }
  }
  return (
    <SheetFrame title="Add to RYVO Wallet" onClose={onClose}>
      <p>Move USDC from Phantom into your RYVO Wallet once. After that, entries, swaps and username sends are instant with no network fee.</p>
      {connected && publicKey ? (
        <>
          <p className="rw-have">Phantom has <b>{balances ? `${usdcText(have)} USDC` : "…"}</b>{balances ? ` · ${tokenAmount(balances.sol)} SOL for the network fee` : ""}</p>
          <AmountField label="Amount to add" value={amount} onChange={setAmount} max={have} />
          {amount && !ok && <small className="rw-hint">{micro < 1_000_000 ? "Add at least 1 USDC." : "That’s more than Phantom holds."}</small>}
          <button className="wl-sheet-primary" disabled={!ok || !!stage} onClick={() => void add()}>{stage ? transferLabel(stage) : ok ? `Add ${usdcText(micro)} USDC` : "Add USDC"}</button>
        </>
      ) : <WalletConnectOptions />}
      {error && <p className="lc-error" role="alert">{error}</p>}
    </SheetFrame>
  );
}

function SwapSheet({ rw, onClose, onDone }: { rw: RyvoWalletState; onClose: () => void; onDone: (credits: number) => void }) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const micro = toMicro(amount);
  const ok = micro >= 1_000_000 && micro <= rw.availableMicro;
  async function swap() {
    setBusy(true); setError("");
    try { const r = await ryvoWallet<{ credits: number }>("swap", { amountMicro: micro }); onDone(r.credits); }
    catch (e) { setError(e instanceof Error ? e.message : "The swap didn’t go through."); }
    finally { setBusy(false); }
  }
  return (
    <SheetFrame title="Swap to RYVO Credit" onClose={onClose}>
      <p>Turn RYVO Wallet USDC into RYVO Credit at 1,000 r/ for every $1. Instant, no fee. Credit can’t be swapped back to USDC.</p>
      <AmountField label={`From RYVO Wallet (${usdcText(rw.availableMicro)} USDC)`} value={amount} onChange={setAmount} max={rw.availableMicro} />
      <p className="rw-have">You get <b>{Number.isFinite(micro) && micro > 0 ? (micro / 1000).toLocaleString() : "0"} r/</b></p>
      <button className="wl-sheet-primary" disabled={!ok || busy} onClick={() => void swap()}>{busy ? "Swapping…" : "Swap"}</button>
      {error && <p className="lc-error" role="alert">{error}</p>}
    </SheetFrame>
  );
}

function WithdrawSheet({ rw, onClose, onDone }: { rw: RyvoWalletState; onClose: () => void; onDone: (micro: number, to: string) => void }) {
  const { publicKey } = useWallet();
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState(publicKey?.toBase58() ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const micro = toMicro(amount);
  const ok = micro >= 1_000_000 && micro <= rw.availableMicro && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(to.trim());
  async function withdraw() {
    setBusy(true); setError("");
    try { await ryvoWallet("withdraw", { amountMicro: micro, wallet: to.trim() }); onDone(micro, to.trim()); }
    catch (e) { setError(e instanceof Error ? e.message : "The withdrawal didn’t go through."); }
    finally { setBusy(false); }
  }
  return (
    <SheetFrame title="Withdraw to Solana" onClose={onClose}>
      <p>Send USDC from your RYVO Wallet to a Solana wallet. It leaves your balance now, and the Ryvo treasury sends it to the address below.</p>
      <AmountField label={`Amount (${usdcText(rw.availableMicro)} USDC available)`} value={amount} onChange={setAmount} max={rw.availableMicro} />
      <label className="rw-amount">To Solana address
        <span><input value={to} autoComplete="off" spellCheck={false} placeholder="Solana wallet address" onChange={(e) => setTo(e.target.value.trim())} /></span>
      </label>
      {publicKey && to === publicKey.toBase58() && <small className="rw-hint">Your connected Phantom wallet.</small>}
      <button className="wl-sheet-primary" disabled={!ok || busy} onClick={() => void withdraw()}>{busy ? "Requesting…" : ok ? `Withdraw ${usdcText(micro)} USDC` : "Withdraw"}</button>
      <p className="rw-hint">Only send to a Solana address that can hold USDC. Withdrawals can’t be reversed.</p>
      {error && <p className="lc-error" role="alert">{error}</p>}
    </SheetFrame>
  );
}


/** Detected Solana wallets as rows; used by the wallet, create and join screens. */
export function WalletConnectOptions() {
  const { wallets, wallet, select, connect, connecting } = useWallet();
  const hydrated = useHydrated();
  const [requested, setRequested] = useState(false);
  const [problem, setProblem] = useState("");

  // select() only picks the adapter; connect once React has applied it.
  useEffect(() => {
    if (!requested || !wallet) return;
    let active = true;
    connect()
      .catch((e: unknown) => { if (active) setProblem(e instanceof Error && e.message ? e.message : "The wallet declined the connection."); })
      .finally(() => { if (active) setRequested(false); });
    return () => { active = false; };
  }, [requested, wallet, connect]);

  // RYVO uses Phantom only. Other wallets that announce themselves to the page (Solflare, Backpack…) are not offered.
  const detected = wallets.filter((w) => (w.adapter.name === "Phantom" || w.adapter.name === MOBILE_ADAPTER) && (w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable));
  const choose = (name: WalletName) => { setProblem(""); select(name); setRequested(true); };

  // The last approved wallet is being restored on its own: don't offer the picker.
  if (hydrated && connecting && !requested && wallet) {
    return (
      <div className="wl-options">
        <div className="wl-option is-reconnecting" role="status">
          <span className="wl-option-glyph" aria-hidden="true"><WalletGlyph /></span>
          <span className="wl-option-copy">
            <b>Reconnecting your wallet…</b>
            <span>{wallet.adapter.name === MOBILE_ADAPTER ? "Restoring your wallet app" : `Restoring ${wallet.adapter.name}`}</span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <>
        {!hydrated ? (
          <div className="wl-options" aria-hidden="true"><div className="wl-option is-placeholder" /></div>
        ) : detected.length ? (
          <div className="wl-options">
            {detected.map((item) => {
              const busy = (connecting || requested) && wallet?.adapter.name === item.adapter.name;
              const mobile = item.adapter.name === MOBILE_ADAPTER;
              return (
                <button key={item.adapter.name} className="wl-option" disabled={connecting || requested} onClick={() => choose(item.adapter.name)}>
                  {mobile ? (
                    <span className="wl-option-glyph" aria-hidden="true"><WalletGlyph /></span>
                  ) : (
                    // Wallet icons are data URIs supplied by the wallet itself.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.adapter.icon} alt="" width={40} height={40} />
                  )}
                  <span className="wl-option-copy">
                    <b>{mobile ? "Open my wallet app" : `Connect ${item.adapter.name}`}</b>
                    <span>{busy ? "Approve in your wallet…" : mobile ? "Phantom recommended" : "Detected in this browser"}</span>
                  </span>
                  <span className="wl-chevron" aria-hidden="true"><ChevronGlyph /></span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="wl-no-wallet">
            <p>RYVO uses Phantom. If it’s installed, unlock it and allow access to this site, then refresh. On a phone, open Ryvo in Phantom’s browser.</p>
            <div>
              <button type="button" className="wl-chip wl-chip-phantom" disabled={connecting || requested} onClick={() => {
                const phantom = wallets.find(item => item.adapter.name === 'Phantom' && item.adapter.readyState === WalletReadyState.Installed);
                if (phantom) choose(phantom.adapter.name);
                else setProblem('Phantom is not available to this page yet. Check the extension’s site access and refresh Ryvo.');
              }}>Connect Phantom</button>
              <a className="wl-chip" href="https://phantom.com/download" target="_blank" rel="noopener noreferrer">Get Phantom</a>
            </div>
          </div>
        )}
      {problem && <p className="wl-error" role="alert">{problem}</p>}
    </>
  );
}

/* ------------------------------------------------------------- pieces */

function AssetRow({ glyph, name, detail, value }: { glyph: ReactNode; name: string; detail: ReactNode; value: ReactNode }) {
  return (
    <div className="wl-row wl-asset">
      <span className="wl-token" aria-hidden="true">{glyph}</span>
      <span className="wl-row-copy"><b>{name}</b><span>{detail}</span></span>
      <strong>{value}</strong>
    </div>
  );
}

function ReceiveDialog({ ref, address }: { ref: React.Ref<HTMLDialogElement>; address: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* clipboard blocked */ }
  };
  return (
    <dialog ref={ref} className="wl-sheet" aria-labelledby="wl-receive-title" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="wl-sheet-body">
        <span className="wl-tile tone-green" aria-hidden="true"><ReceiveGlyph /></span>
        <h2 id="wl-receive-title">Receive on Solana</h2>
        <p>Send only USDC or SOL on the Solana network to this address. Other networks will lose funds.</p>
        <code className="wl-full-address">{address}</code>
        <button className="wl-sheet-primary" onClick={copy}>{copied ? "Address copied" : "Copy address"}</button>
        <form method="dialog"><button className="wl-sheet-secondary">Done</button></form>
      </div>
    </dialog>
  );
}

function Skeleton({ wide }: { wide?: boolean }) {
  return <span className={`wl-skeleton${wide ? " is-wide" : ""}`} aria-label="Loading" />;
}

/* -------------------------------------------------------------- glyphs */

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const Svg = ({ children, size = 22 }: { children: ReactNode; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">{children}</svg>
);
const ReceiveGlyph = () => <Svg><path {...stroke} d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19h14" /></Svg>;
const SendGlyph = () => <Svg><path {...stroke} d="M12 20V9m0 0 4.5 4.5M12 9l-4.5 4.5M5 5h14" /></Svg>;
const SwapGlyph = () => <Svg><path {...stroke} d="M7 7h11l-3.5-3.5M17 17H6l3.5 3.5" /></Svg>;
const P2PGlyph = () => <Svg><circle {...stroke} cx="8" cy="8" r="3" /><circle {...stroke} cx="16" cy="16" r="3" /><path {...stroke} d="M14 6h4v4M10 18H6v-4" /></Svg>;
const WalletGlyph = () => <Svg size={24}><path {...stroke} d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v3" /><rect {...stroke} x="4" y="8" width="16" height="11" rx="2.5" /><circle cx="16" cy="13.5" r="1.3" fill="currentColor" /></Svg>;
const ChevronGlyph = () => <Svg size={18}><path {...stroke} d="m9 6 6 6-6 6" /></Svg>;
const MoreGlyph = () => <Svg size={20}><circle cx="12" cy="5.5" r="1.7" fill="currentColor" /><circle cx="12" cy="12" r="1.7" fill="currentColor" /><circle cx="12" cy="18.5" r="1.7" fill="currentColor" /></Svg>;
const EyeGlyph = () => <Svg size={20}><path {...stroke} d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle {...stroke} cx="12" cy="12" r="3" /></Svg>;
const EyeOffGlyph = () => <Svg size={20}><path {...stroke} d="M3 3l18 18M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3.1 3.9M6.3 7.3A16.6 16.6 0 0 0 2.5 12S6 18.5 12 18.5a9.3 9.3 0 0 0 4.2-1M9.9 9.9a3 3 0 0 0 4.2 4.2" /></Svg>;
const UsdcGlyph = () => (
  <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"><circle cx="20" cy="20" r="20" fill="#2775CA" /><path d="M24.6 22.6c0-2.4-1.5-3.3-4.4-3.6-2.1-.3-2.5-.9-2.5-1.8s.7-1.6 2.1-1.6c1.2 0 1.9.4 2.2 1.4.1.2.2.3.4.3h1.2c.3 0 .5-.2.5-.5-.3-1.5-1.5-2.6-3.1-2.8v-1.7c0-.3-.2-.5-.6-.5h-1.1c-.3 0-.5.2-.6.5v1.6c-2.1.3-3.4 1.7-3.4 3.4 0 2.3 1.4 3.2 4.3 3.5 1.9.3 2.6.8 2.6 1.9s-1 1.8-2.3 1.8c-1.8 0-2.4-.8-2.6-1.8 0-.3-.3-.4-.5-.4h-1.2c-.3 0-.5.2-.5.5.3 1.7 1.4 2.8 3.6 3.2v1.7c0 .3.2.5.6.5h1.1c.3 0 .5-.2.6-.5v-1.7c2.1-.3 3.5-1.8 3.5-3.6Z" fill="#fff" /><path d="M16.1 29.9c-5.5-2-8.3-8-6.3-13.4 1-2.9 3.4-5.2 6.3-6.3.3-.1.4-.3.4-.6v-1c0-.3-.1-.5-.4-.5h-.1a12.6 12.6 0 0 0 0 24c.3.1.5 0 .6-.3V31c0-.5-.2-.8-.5-1.1Zm7.9-22.3c-.3-.1-.5 0-.6.3V9c0 .3.2.6.5.7 5.5 2 8.3 8 6.3 13.4-1 2.9-3.4 5.2-6.3 6.3-.3.1-.4.3-.4.6v1c0 .3.1.5.4.5h.1a12.6 12.6 0 0 0 0-24Z" fill="#fff" /></svg>
);
const SolGlyph = () => (
  <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
    <defs><linearGradient id="wl-sol" x1="8" y1="30" x2="32" y2="10" gradientUnits="userSpaceOnUse"><stop stopColor="#9945FF" /><stop offset="1" stopColor="#14F195" /></linearGradient></defs>
    <circle cx="20" cy="20" r="20" fill="#0c0c10" />
    <path fill="url(#wl-sol)" d="M13.3 24.4a.6.6 0 0 1 .4-.2h14.4c.3 0 .4.3.2.5l-2.6 2.7a.6.6 0 0 1-.4.1H10.9c-.3 0-.4-.3-.2-.5l2.6-2.6Zm0-11.3a.6.6 0 0 1 .4-.1h14.4c.3 0 .4.3.2.5l-2.6 2.6a.6.6 0 0 1-.4.2H10.9c-.3 0-.4-.3-.2-.5l2.6-2.7Zm13 5.6a.6.6 0 0 0-.4-.2H11.5c-.3 0-.4.4-.2.6l2.6 2.6c.1.1.3.2.4.2h14.4c.3 0 .4-.4.2-.6l-2.6-2.6Z" />
  </svg>
);
