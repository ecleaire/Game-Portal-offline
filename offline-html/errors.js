// Classification uses explicit codes/names, never guesses an offline NAS from
// free-form text. Diagnostics remain in this window and are never uploaded.
const definitions={
 NotAllowedError:['ACCESS_DENIED','アクセスが許可されていません。','保存先のアクセス許可を確認し、再接続してください。'],
 SecurityError:['ACCESS_RESTRICTED','この画面ではアクセスが制限されています。','HTML版はPC版Chromeで直接開き、アクセス許可を確認してください。'],
 NotFoundError:['FILE_NOT_FOUND','必要なファイルまたはフォルダーが見つかりません。','保存先が移動・削除されていないか確認し、再接続してください。'],
 NotReadableError:['READ_FAILED','ファイルを読み取れません。','保存先への接続やアクセス権、他のアプリで使用中でないか確認してください。'],
 NoModificationAllowedError:['WRITE_DENIED','保存先へ書き込めません。','読み取り専用の設定や他のアプリでの使用状況を確認してください。'],
 QuotaExceededError:['STORAGE_FULL','保存に使える領域が不足しています。','このPCと保存先の空き容量・保存上限を確認し、画面を閉じずに再試行してください。'],
 NetworkError:['CONNECTION_FAILED','保存先との通信に失敗しました。','NASや起動補助への接続を確認し、再接続してください。'],
 TimeoutError:['RESPONSE_TIMEOUT','処理が時間内に完了しませんでした。','接続を確認してください。保存中だった場合は、再保存の前に保存結果を確認してください。'],
 InvalidStateError:['STORAGE_UNAVAILABLE','保存領域を現在利用できません。','未保存のデータがある場合は画面を閉じず、接続と保存結果を確認してください。'],
 AbortError:['OPERATION_ABORTED','処理が中断されました。','保存中だった場合は、再保存の前に保存結果を確認してください。']
};
const domainCodes=new Set(['SETTINGS_SAVE_UNCONFIRMED','CONTENT_UPDATE_UNCONFIRMED','LIBRARY_ID_CHANGED','LIBRARY_INCOMPATIBLE','FOLDER_PERMISSION_CONTEXT','STALE_SAVE_CHOICE','DESKTOP_READ_FALLBACK_FAILED']);
// Published support numbers are stable across versions.
const numbers={
 ACCESS_DENIED:1001,ACCESS_RESTRICTED:1002,FILE_NOT_FOUND:1003,READ_FAILED:1004,
 WRITE_DENIED:1005,CONNECTION_FAILED:1006,RESPONSE_TIMEOUT:1007,STORAGE_UNAVAILABLE:1008,
 FOLDER_PERMISSION_CONTEXT:1009,LIBRARY_ID_CHANGED:1010,LIBRARY_INCOMPATIBLE:1011,
 DESKTOP_READ_FALLBACK_FAILED:1012,STORAGE_FULL:2001,SETTINGS_SAVE_UNCONFIRMED:2002,
 CONTENT_UPDATE_UNCONFIRMED:2003,STALE_SAVE_CHOICE:2004,LOCAL_SAVE_FAILED:2005,
 UPLOAD_LIMIT:3001,UPLOAD_TYPE:3002,SINGLE_FILE_LIMIT:3003,ENTRY_MISSING:3004,
 ZIP_INVALID:3005,ZIP_INCOMPLETE:3007,ZIP_ENTRY_LIMIT:3008,ZIP_ENCRYPTED:3009,ZIP_METHOD:3010,ZIP_EXPANDED_LIMIT:3011,DEPENDENCY_MISSING:3006,PLAYER_RUNTIME:4001,FULLSCREEN_FAILED:4002,WEBGL_FAILED:4003,
 OPERATION_ABORTED:9001,OPERATION_FAILED:9999
};
export function describeError(error, fallback='OPERATION_FAILED'){
 const chain=[],seen=new Set();let current=error;
 while(current&&chain.length<8&&!seen.has(current)){
  seen.add(current);chain.push(current);current=current.cause;
 }
 // Uncertain writes must retain their verification instructions, even when
 // their underlying cause is an abort, quota error or disconnected device.
 const domain=chain.find(e=>domainCodes.has(e.code)) || chain.find(e=>typeof e.code==="string" && Object.hasOwn(numbers,e.code));
 const named=chain.find(e=>Object.hasOwn(definitions,e.name));
 const selected=domain||named||error;
 const known=!domain&&Object.hasOwn(definitions,selected?.name)&&definitions[selected.name];
 const code=domain?.code||known?.[0]||(Object.hasOwn(numbers,fallback)?fallback:'OPERATION_FAILED');
 const original=typeof error?.message==='string'?error.message:typeof error==='string'?error:'';
 // An outer operation error may explain what was preserved and how to retry.
 // Keep that context instead of replacing it with its low-level cause.
 const context=error!==named&&original?original:null;
 const message=domain?.userMessage||domain?.message||context||(typeof named?.userMessage==='string'&&named.userMessage?named.userMessage:null)||(known?known[1]+' '+known[2]:original)||'操作を完了できませんでした。もう一度確認してください。';
 const details=chain.map(e=>(typeof e.name==='string'?e.name:'Error')+(typeof e.code==='string'?' / '+e.code:'')+'\n'+(typeof e.message==='string'?e.message:'')).join('\n原因：\n');
 const number="GP-"+numbers[code];
 return {code,number,message,display:message+"（エラー番号 "+number+"）",details};
}

export function recoveryHint(code){
 const known=Object.values(definitions).find(row=>row[0]===code);
 if(known)return known[2];
 switch(code){
  case 'LIBRARY_ID_CHANGED':return '元の保管フォルダーを選び直してください。別のフォルダーには保存しないでください。';
  case 'LIBRARY_INCOMPATIBLE':return '共有する全PCのランチャーのバージョンを確認してください。';
  case 'FOLDER_PERMISSION_CONTEXT':case 'DESKTOP_READ_FALLBACK_FAILED':return '設定の「接続」で元の保存先とアクセス許可を確認してください。';
  case 'CONTENT_UPDATE_UNCONFIRMED':case 'SETTINGS_SAVE_UNCONFIRMED':return '同じ操作を繰り返さず、接続を戻してから保存結果を確認してください。';
  case 'LOCAL_SAVE_FAILED':return '画面を閉じず、このPCの空き容量を確認して保存を再試行してください。';
  case 'STALE_SAVE_CHOICE':return '共有セーブの状態を読み直し、最新の内容を確認してください。';
  case 'PLAYER_RUNTIME':return 'ゲームの起動ファイルと必要な素材がそろっているか確認してください。';
  case 'FULLSCREEN_FAILED':return '通常画面でも遊べます。ゲームに戻り「全画面」を押し直してください。';
  case 'WEBGL_FAILED':return 'ほかのゲームを閉じて再試行してください。改善しない場合はChromeのグラフィックアクセラレーションを確認してください。';
  case 'ENTRY_MISSING':case 'DEPENDENCY_MISSING':return 'Web書き出しのHTMLと関連ファイルを、元のフォルダー構成のまま用意してください。';
  case 'ZIP_ENCRYPTED':case 'ZIP_METHOD':return '暗号化せず、標準のZIP形式で作り直してください。';
  case 'ZIP_INCOMPLETE':case 'ZIP_INVALID':return 'コピーが完了しているか確認し、元のファイルからZIPを作り直してください。';
  case 'UPLOAD_TYPE':return '対応するゲーム形式と拡張子を確認してください。';
  case 'UPLOAD_LIMIT':case 'SINGLE_FILE_LIMIT':case 'ZIP_ENTRY_LIMIT':case 'ZIP_EXPANDED_LIMIT':return '不要なファイルを除き、ファイル数と展開後の容量を確認してください。';
  default:return '保存中の場合は結果を確認してから再操作してください。解決しないときはエラー番号を管理者に伝えてください。';
 }
}

export function errorGuide(){
 const titles={
  ACCESS_DENIED:'フォルダーの許可がない', ACCESS_RESTRICTED:'アクセス制限', FILE_NOT_FOUND:'ファイルが見つからない',
  READ_FAILED:'読み込みに失敗', WRITE_DENIED:'書き込みができない', CONNECTION_FAILED:'共有フォルダーの切断・通信エラー',
  RESPONSE_TIMEOUT:'読み込みや保存が終わらない・タイムアウト', STORAGE_UNAVAILABLE:'保存先を使えない',
  FOLDER_PERMISSION_CONTEXT:'フォルダーを選べない', LIBRARY_ID_CHANGED:'別の保存先に切り替わった',
  LIBRARY_INCOMPATIBLE:'バージョンが合わない', DESKTOP_READ_FALLBACK_FAILED:'アプリから読み込めない',
  STORAGE_FULL:'空き容量不足', SETTINGS_SAVE_UNCONFIRMED:'設定の保存結果が不明',
  CONTENT_UPDATE_UNCONFIRMED:'ゲーム更新の結果が不明', STALE_SAVE_CHOICE:'別のPCでセーブが変わった・競合',
  LOCAL_SAVE_FAILED:'このPCにセーブできない', UPLOAD_LIMIT:'ゲームが大きすぎる', UPLOAD_TYPE:'未対応の形式',
  SINGLE_FILE_LIMIT:'ファイルのサイズ超過', ENTRY_MISSING:'起動用HTMLがない', ZIP_INVALID:'ZIPを開けない',
  DEPENDENCY_MISSING:'素材や関連ファイルがない', ZIP_INCOMPLETE:'ZIPが途中で切れている',
  ZIP_ENTRY_LIMIT:'ZIPのファイル数が多い', ZIP_ENCRYPTED:'パスワード付きZIP', ZIP_METHOD:'未対応の圧縮方式',
  ZIP_EXPANDED_LIMIT:'ZIPの展開後の容量超過', PLAYER_RUNTIME:'ゲームが起動しない・実行エラー',
  FULLSCREEN_FAILED:'全画面にならない', WEBGL_FAILED:'WebGL・3D描画ができない',
  OPERATION_ABORTED:'操作の中止', OPERATION_FAILED:'その他のエラー'
 };
 return Object.entries(numbers).map(([code,id])=>({number:'GP-'+id,title:titles[code],hint:recoveryHint(code)}));
}
