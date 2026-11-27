import 'server-only';
import {PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {buildTransfer,connection,findTransfer,KnownError,usdcTransfer} from '@/lib/server/usdc';
export function assetInstructions(asset:string,from:PublicKey,to:PublicKey,amount:bigint,reference:PublicKey){
 if(asset==='USDC')return usdcTransfer(from,to,amount,reference);
 if(asset!=='SOL')throw new KnownError('Unsupported wallet asset.');
 const ix=SystemProgram.transfer({fromPubkey:from,toPubkey:to,lamports:amount});ix.keys.push({pubkey:reference,isSigner:false,isWritable:false});return [ix];
}
export async function buildAssetTransfer(asset:string,from:PublicKey,to:PublicKey,amount:bigint,reference:PublicKey){
 if(asset==='USDC')return buildTransfer(from,to,amount,reference);
 if(asset!=='SOL')throw new KnownError('Unsupported wallet asset.');
 const balance=await connection.getBalance(from,'confirmed');
 if(BigInt(balance)<amount+BigInt(100000))throw new KnownError('Leave a little SOL in your wallet for the network fee.');
 const block=await connection.getLatestBlockhash('confirmed');const tx=new Transaction({feePayer:from,blockhash:block.blockhash,lastValidBlockHeight:block.lastValidBlockHeight}).add(...assetInstructions(asset,from,to,amount,reference));
 return {transaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),lastValidBlockHeight:block.lastValidBlockHeight};
}
export async function findAssetTransfer(asset:string,signature:string,to:PublicKey,amount:bigint,opts:{reference?:string;from?:PublicKey}={}){
 if(asset==='USDC')return findTransfer(signature,to,amount,opts);
 if(asset!=='SOL')throw new KnownError('Unsupported wallet asset.');
 const tx=await connection.getParsedTransaction(signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});if(!tx||tx.meta?.err)return null;
 const keys=tx.transaction.message.accountKeys;if(opts.reference&&!keys.some(k=>k.pubkey.toBase58()===opts.reference))return null;
 for(const ix of tx.transaction.message.instructions){if(!('parsed' in ix)||!ix.programId.equals(SystemProgram.programId)||ix.parsed?.type!=='transfer')continue;const info=ix.parsed.info;if(info.destination!==to.toBase58()||String(info.lamports)!==amount.toString()||(opts.from&&info.source!==opts.from.toBase58()))continue;if(!keys.some(k=>k.signer&&k.pubkey.toBase58()===info.source))continue;return info.source as string;}
 return null;
}
