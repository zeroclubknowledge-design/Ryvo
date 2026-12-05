import Link from "next/link";
import { Icon } from "@/components/collection-art";

export function CollectionViewSwitch({id,view}:{id:string;view:"collectible"|"board"|"marketplace"}) {
 return <nav className="collection-view-switch" aria-label="Collection view">
  <Link href={`/collection/${id}`} aria-current={view==="collectible"?"page":undefined}><Icon name="spark" size={14}/><span>Collectible</span></Link>
  <Link href={`/board/${id}`} aria-current={view==="board"?"page":undefined}><Icon name="boards" size={14}/><span>My Board</span></Link>
  <Link href={`/marketplace/${id}`} aria-current={view==="marketplace"?"page":undefined}><Icon name="marketplace" size={14}/><span>Marketplace</span></Link>
 </nav>;
}
