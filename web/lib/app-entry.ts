export const RETURN_AFTER_MS = 30 * 60 * 1000;
export type LastVisit = {path:string;at:number};
export const isAppPath=(path:string)=>/^\/(explore|boards|board\/[a-z0-9-]+|marketplace\/[a-z0-9-]+|create|referrals|wallet(\/p2p)?|notifications|players(\/[a-z0-9-]+)?|profile(\/edit)?|pro|tasks|merchant(\/[a-z0-9-]+)?|admin(\/[a-z0-9-]+)?|collection\/[a-z0-9-]+)$/.test(path);
export function resumeDestination(path:string,saved:LastVisit|null,now:number,pwaLaunch=false){
 if(!isAppPath(path))return null;
 if(saved&&Number.isFinite(saved.at)&&now-saved.at>=RETURN_AFTER_MS)return path==='/explore'?null:'/explore';
 if(pwaLaunch&&saved&&now>=saved.at&&now-saved.at<RETURN_AFTER_MS&&isAppPath(saved.path)&&saved.path!==path)return saved.path;
 return null;
}
