import Link from "next/link";
import { Icon } from "@/components/collection-art";

type BackProps={label?:string;ariaLabel:string;className?:string};
export function BackLink({href,label="Back",ariaLabel,className=""}:BackProps&{href:string}){
 return <Link href={href} prefetch className={`back-pill ${className}`} aria-label={ariaLabel}><Icon name="back" size={17}/><span>{label}</span></Link>;
}
export function BackButton({onClick,label="Back",ariaLabel,className=""}:BackProps&{onClick:()=>void}){
 return <button type="button" className={`back-pill ${className}`} aria-label={ariaLabel} onClick={onClick}><Icon name="back" size={17}/><span>{label}</span></button>;
}
/** Icon-only back control: a round button with a left chevron. */
export function BackIconLink({href,ariaLabel,className=""}:{href:string;ariaLabel:string;className?:string}){
 return <Link href={href} prefetch className={`back-icon ${className}`} aria-label={ariaLabel}><Icon name="arrowLeft" size={20}/></Link>;
}
