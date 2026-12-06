import Image from 'next/image';
import type {CSSProperties} from 'react';

/** Same layered depth, float and turn as the Universal Piece, with each asset's own mark. */
export function WalletAsset3D({kind}:{kind:'wallet'|'credit'}){
 const face=kind==='wallet'?<Image src="/ryvo-logo-mark.png" alt="" width={44} height={44}/>:<span className="asset-credit-glyph credit-symbol-ink">r/</span>;
 return <span className={`wallet-asset-3d asset-${kind}`} aria-hidden="true"><span className="u3d-float"><span className="u3d-turn">{Array.from({length:6},(_,i)=><span className="asset-depth" style={{'--depth':i+1} as CSSProperties} key={i}>{kind==='wallet'?<Image src="/ryvo-logo-mark.png" alt="" width={44} height={44}/>:<span className="asset-credit-glyph">r/</span>}</span>)}<span className="asset-face">{face}</span></span></span></span>;
}
