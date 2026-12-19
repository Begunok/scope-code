const termuxExecutable=/^\/data\/(?:data|user\/\d+)\/[^/]+\/files\/usr\/bin\//;

/** Current Termux Node builds report android; also handle older Linux-labelled builds
 * installed in a real Android app prefix. Don't infer native Android from PREFIX alone:
 * Linux running under PRoot can inherit Termux variables. */
export function isAndroidHost({platform=process.platform,execPath=process.execPath}={}){
 return platform==='android'||(platform==='linux'&&termuxExecutable.test(execPath));
}

export function platformLabel(options={}){
 const platform=options.platform??process.platform;
 if(isAndroidHost(options))return 'Android/Termux';
 return ({linux:'Linux',darwin:'macOS',win32:'Windows'})[platform]??platform;
}

export const androidSandboxNotice='Termux sandbox is experimental on arm64/x64. Run scopecode sandbox doctor to check QEMU.';

export function termuxFilesRoot(execPath=process.execPath){
 const hit=/^(\/data\/(?:data|user\/\d+)\/[^/]+\/files)\/usr\/bin\//.exec(execPath);
 return hit?.[1]??null;
}
export const termuxQemuInstall='pkg install qemu-system-x86-64-headless qemu-utils';
