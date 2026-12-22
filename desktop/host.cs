using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Reflection;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class DesktopProgram {
    internal static string HtmlFallback { get { return "\n\n全版ZIPを展開し、HTML フォルダー内の " + (PlayerOnly ? "プレイ用 / GAME-PORTAL-PLAY.html" : "クリエイター用 / GAME-PORTAL.html") + " を Chrome で開くこともできます。"; } }
    internal static readonly bool PlayerOnly="__EDITION__"=="player";
    internal static void CheckPlayerWrite(string path,bool directory=false){
        if(!PlayerOnly)return;
        bool allowed=directory&&path=="リアクション記録"||!directory&&System.Text.RegularExpressions.Regex.IsMatch(path,@"\Aリアクション記録/reactions-[a-f0-9]{32}\.json\z")||directory&&(path==".gameportal"||path==".gameportal/shared-saves"||path==".gameportal/reactions"||System.Text.RegularExpressions.Regex.IsMatch(path,@"\A\.gameportal/(?:shared-saves|reactions)/[a-f0-9]{32}\z"))||!directory&&System.Text.RegularExpressions.Regex.IsMatch(path,@"\A\.gameportal/(?:shared-saves|reactions)/[a-f0-9]{32}/[a-f0-9]{32}\.json\z");
        if(!allowed)throw new UnauthorizedAccessException("ゲームの追加・変更はクリエイター版で行ってください。");
    }
    internal const string AppUrl="https://gameportal.desktop.invalid/index.html";
    internal static byte[] Resource(string name){using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream(name)){if(input==null)throw new IOException("内蔵ファイルがありません："+name);using(var output=new MemoryStream()){input.CopyTo(output);return output.ToArray();}}}
    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]static extern IntPtr LoadLibrary(string path);
    [STAThread]static void Main(string[] args){
        try{
            if(args.Length==3&&args[0]=="--self-test-shared-lock"){
                try{using(var held=DesktopSharedConnection.Acquire(Path.GetFullPath(args[1]))){File.WriteAllText(args[2],"ready");Thread.Sleep(Timeout.Infinite);}}catch{Environment.ExitCode=2;}return;
            }
            string profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"GamePortalDesktop"),library=null,ready=null,selfTest=null;int port=0;bool testing=false;
            for(int i=0;i<args.Length;i++){
                if(args[i]=="--profile")profile=Path.GetFullPath(args[++i]);else if(args[i]=="--library")library=Path.GetFullPath(args[++i]);else if(args[i]=="--debug-port")port=Int32.Parse(args[++i]);else if(args[i]=="--ready-file")ready=Path.GetFullPath(args[++i]);else if(args[i]=="--self-test")selfTest=Path.GetFullPath(args[++i]);else if(args[i]=="--test-mode")testing=true;else throw new Exception("起動オプションを確認してください。");
            }
            if(selfTest!=null){DesktopSelfTest.Run(selfTest);return;}
            if(port!=0&&(port<1024||port>65535))throw new Exception("検証用ポートを確認してください。");
            Directory.CreateDirectory(profile);string libraries=Path.Combine(profile,"runtime-__DESKTOP_VERSION__");Directory.CreateDirectory(libraries);
            AppDomain.CurrentDomain.AssemblyResolve+=(sender,eventArgs)=>{string name=new AssemblyName(eventArgs.Name).Name;if(name=="Microsoft.Web.WebView2.Core"||name=="Microsoft.Web.WebView2.WinForms")return Assembly.Load(Resource(name+".dll"));return null;};
            string loader=Path.Combine(libraries,"WebView2Loader.dll");byte[] loaderBytes=Resource("WebView2Loader.dll");if(!File.Exists(loader)||!File.ReadAllBytes(loader).SequenceEqual(loaderBytes))File.WriteAllBytes(loader,loaderBytes);
            if(LoadLibrary(loader)==IntPtr.Zero)throw new Exception("WebView2の起動部品を読み込めませんでした。");
            Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);Start(profile,library,port,ready,testing);
        }catch(Exception error){if(args.Contains("--self-test")){int index=Array.IndexOf(args,"--self-test");if(index+1<args.Length)File.WriteAllText(Path.Combine(args[index+1],"failure.txt"),error.ToString());}else MessageBox.Show(error.Message+HtmlFallback,"GAME PORTAL デスクトップ試作版",MessageBoxButtons.OK,MessageBoxIcon.Error);Environment.ExitCode=1;}
    }
    [MethodImpl(MethodImplOptions.NoInlining)]static void Start(string profile,string library,int port,string ready,bool testing){Application.Run(new DesktopForm(profile,library,port,ready,testing));}
}

internal sealed class DesktopForm : Form {
    readonly WebView2 view=new WebView2();readonly DesktopFiles files;readonly string profile,initialLibrary,ready;readonly int port;readonly bool testing;
    bool appFullscreen;Form playerHost,fullscreenHost;Panel playerNotice;Label playingTitle;bool returningPlayer,playerClosePending;int playerCloseGeneration,playerWindowGeneration;System.Windows.Forms.Timer playerCloseTimer;
    System.Drawing.Rectangle fullscreenBounds;FormBorderStyle fullscreenBorder;FormWindowState fullscreenState;
    Form ActiveHost {get{return playerHost!=null&&!playerHost.IsDisposed?playerHost:this;}}
    readonly byte[] page=DesktopProgram.Resource("GAME-PORTAL-DESKTOP.html");int nativeGames;
    internal DesktopForm(string profile,string library,int port,string ready,bool testing){
        this.profile=profile;this.initialLibrary=library;this.port=port;this.ready=ready;this.testing=testing;files=new DesktopFiles(profile,AppDomain.CurrentDomain.BaseDirectory);
        Text="GAME PORTAL "+(DesktopProgram.PlayerOnly?"プレイ専用":"クリエイター")+" __DESKTOP_VERSION__";Width=1280;Height=900;MinimumSize=new System.Drawing.Size(640,480);StartPosition=FormStartPosition.CenterScreen;
        if(testing){Opacity=0;ShowInTaskbar=false;}view.Dock=DockStyle.Fill;Controls.Add(view);Shown+=async(sender,eventArgs)=>await Initialize();
        try { Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
        catch (Exception) { /* Shell icon lookup may be unavailable on network shares. */ }
        closeTimer.Tick+=CloseTimeout;FormClosing+=OnClosing;FormClosed+=(sender,e)=>{closeTimer.Dispose();if(playerCloseTimer!=null)playerCloseTimer.Dispose();if(playerHost!=null){closing=true;playerHost.Close();playerHost.Dispose();playerHost=null;}};
    }
    async Task Initialize(){
        try{
            var options=new CoreWebView2EnvironmentOptions();if(port!=0)options.AdditionalBrowserArguments="--remote-debugging-port="+port;
            var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(profile,"WebView"),options);await view.EnsureCoreWebView2Async(environment);
            var core=view.CoreWebView2;core.Settings.AreHostObjectsAllowed=false;core.Settings.IsWebMessageEnabled=true;core.Settings.AreDevToolsEnabled=testing;core.Settings.IsStatusBarEnabled=false;
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);core.WebResourceRequested+=Resources;core.WebMessageReceived+=Message;
            core.NavigationStarting+=(sender,e)=>{if(e.Uri.Split('#')[0]!=DesktopProgram.AppUrl||files.HasWriters)e.Cancel=true;};
            core.NewWindowRequested+=(sender,e)=>{e.Handled=true;Uri url;if(e.IsUserInitiated&&Uri.TryCreate(e.Uri,UriKind.Absolute,out url)&&(url.Scheme=="https"||url.Scheme=="http"))try{Process.Start(url.AbsoluteUri);}catch(Exception){}};
            core.ContainsFullScreenElementChanged+=(sender,e)=>SetPlayerFullscreen(appFullscreen||core.ContainsFullScreenElement);
            core.PermissionRequested+=(sender,e)=>{e.State=CoreWebView2PermissionState.Deny;};
            core.ProcessFailed+=async(sender,e)=>{if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited||e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited)await Task.Run(()=>files.ReleaseUncommitted());};
            core.DownloadStarting+=(sender,e)=>{if(!e.DownloadOperation.Uri.StartsWith("blob:")){e.Cancel=true;return;}using(var dialog=new SaveFileDialog()){dialog.FileName=Path.GetFileName(e.ResultFilePath);if(dialog.ShowDialog(ActiveHost)!=DialogResult.OK)e.Cancel=true;else e.ResultFilePath=dialog.FileName;}};
            if(initialLibrary!=null){var root=await Task.Run(()=>files.Register(initialLibrary));await Task.Run(()=>files.Remember(root,!DesktopProgram.PlayerOnly));}
            core.Navigate(DesktopProgram.AppUrl);if(ready!=null)File.WriteAllText(ready,files.Serialize(new {ready=true,port=port}),new UTF8Encoding(false));
        }catch(Exception error){MessageBox.Show(ActiveHost,"起動できませんでした。Microsoft Edge WebView2 Runtimeを確認してください。\n"+error.Message+DesktopProgram.HtmlFallback,"GAME PORTAL",MessageBoxButtons.OK,MessageBoxIcon.Error);Close();}
    }
    async void Resources(object sender,CoreWebView2WebResourceRequestedEventArgs e){
        var deferral=e.GetDeferral();
        try{
            var uri=new Uri(e.Request.Uri);
            if(uri.GetLeftPart(UriPartial.Path)==DesktopProgram.AppUrl&&e.Request.Method=="GET") {e.Response=view.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(page,false),200,"OK","Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");return;}
            if(uri.Host!="gameportal.desktop.invalid"||uri.Scheme!="https"||!uri.AbsolutePath.StartsWith("/io/"))throw new UnauthorizedAccessException("外部への接続は許可していません。");
            // Authenticate without filesystem IO on the UI thread. Read/commit
            // validate the library identity in their background worker below.
            var query=System.Web.HttpUtility.ParseQueryString(uri.Query);var root=files.Known(query["root"]??"");string path=query["path"]??"",secret;
            try{secret=e.Request.Headers.GetHeader("X-Game-Portal-Desktop");}catch{secret="";}if(secret!=root.Secret)throw new UnauthorizedAccessException("起動元を確認してください。");
            if(uri.AbsolutePath=="/io/read"&&e.Request.Method=="GET"){
                var read=await Task.Run(()=>{Stream stream=files.Read(root,path);try{return Tuple.Create(stream,stream.Length);}catch{stream.Dispose();throw;}});
                try{e.Response=view.CoreWebView2.Environment.CreateWebResourceResponse(read.Item1,200,"OK","Content-Type: application/octet-stream\r\nCache-Control: no-store\r\nContent-Length: "+read.Item2);}
                catch(COMException){read.Item1.Dispose();e.Response=JsonResponse(new {name="NetworkError",message="Windowsの応答ストリームを作成できませんでした。"},400);}
                catch{read.Item1.Dispose();throw;}return;
            }
            if(uri.AbsolutePath=="/io/write"&&e.Request.Method=="POST"){
                DesktopProgram.CheckPlayerWrite(path);
                // No timeout or cancellation: a committed write must be verified, never retried blindly.
                string spool=Path.Combine(profile,"write-"+DesktopFiles.Secret()+".tmp");
                try{
                    using(var output=new FileStream(spool,FileMode.CreateNew,FileAccess.Write,FileShare.None)){byte[] buffer=new byte[65536];int count;long total=0;var input=e.Request.Content;if(input!=null)while((count=await input.ReadAsync(buffer,0,buffer.Length))!=0){total+=count;if(total>int.MaxValue)throw new IOException("1ファイル2GB未満であることを確認してください。");await output.WriteAsync(buffer,0,count);}}
                    await Task.Run(()=>{using(var input=File.OpenRead(spool))files.CommitWrite(root,path,query["writer"]??"",input);});
                }finally{if(File.Exists(spool))File.Delete(spool);}
                e.Response=JsonResponse(new {written=true},200);return;
            }
            throw new UnauthorizedAccessException("この操作は許可していません。");
        }catch(Exception error){if(!IsDisposed&&!view.IsDisposed&&view.CoreWebView2!=null)try{e.Response=JsonResponse(new {message=error.Message,name=DesktopFiles.ErrorName(error)},400);}catch{}}
        finally{try{deferral.Complete();}catch{}}
    }
    CoreWebView2WebResourceResponse JsonResponse(object data,int status){return view.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(files.Serialize(data))),status,"Response","Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store");}
    async void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        if(String.IsNullOrEmpty(e.Source)||e.Source.Split('#')[0]!=DesktopProgram.AppUrl)return;
        int id=0;
        try{
            if(e.WebMessageAsJson.Length>16384)throw new IOException("操作の内容が大きすぎます。");var data=files.Parse(e.WebMessageAsJson);object number;if(!data.TryGetValue("id",out number)||!(number is int)||(int)number<=0)throw new IOException("操作の番号を確認してください。");id=(int)number;
            string op=DesktopFiles.Text(data,"op");object value=null;
            if(op=="playerCloseSettled"){object generation;if(data.TryGetValue("generation",out generation)&&generation is int&&(int)generation==playerCloseGeneration){playerClosePending=false;if(playerCloseTimer!=null)playerCloseTimer.Stop();}return;}
            if(op=="closeReady"){
                object ticket;
                if(!closePending||!data.TryGetValue("generation",out ticket)||!(ticket is int)||(int)ticket!=closeGeneration)return;
                closeTimer.Stop();closePending=false;
                if(!files.HasWriters&&nativeGames==0&&DesktopFiles.Flag(data,"allowed")){closing=true;Close();}else MessageBox.Show(ActiveHost,"処理中または未保存の内容があります。保存を完了してから閉じてください。","GAME PORTAL");return;}
            if(op=="closeWindow"){BeginInvoke(new Action(()=>Close()));return;}
            if(op=="openPlaybackFile"){
                var root=files.Known(DesktopFiles.Text(data,"root"));
                string path=DesktopFiles.Text(data,"path");
                if(!new[]{".zip",".wasm",".pck",".html",".htm"}.Contains(Path.GetExtension(path),StringComparer.OrdinalIgnoreCase))
                    throw new IOException("ゲーム用ファイルを確認してください。");
                string full=await Task.Run(()=>files.Full(root,path));
                if(IsDisposed||view.IsDisposed||view.CoreWebView2==null)return;
                var core=view.CoreWebView2;
                if(core.Source.Split('#')[0]!=DesktopProgram.AppUrl)return;
                // Only the trusted top-level launcher receives a handle, never a game.
                var handle=core.Environment.CreateWebFileSystemFileHandle(full,CoreWebView2FileSystemHandlePermission.ReadOnly);
                core.PostWebMessageAsJson(files.Serialize(new {id=id,ok=true}),new System.Collections.Generic.List<object>{handle});
                return;
            }
            if(op=="appFullscreen"){appFullscreen=DesktopFiles.Flag(data,"active");SetPlayerFullscreen(appFullscreen||view.CoreWebView2.ContainsFullScreenElement);value=appFullscreen;}
            else if(op=="playerWindow"){SetPlayerWindow(DesktopFiles.Flag(data,"open"),DesktopFiles.Text(data,"title"));value=PlayerWindowState();}
            else if(op=="playerWindowState")value=PlayerWindowState();
            else if(op=="closePlayerWindow"){if(playerHost!=null)playerHost.Close();value=PlayerWindowState();}
            else if(op=="select"){
                string chosen=DesktopFolderDialog.Choose(ActiveHost.Handle);if(chosen!=null)value=files.Record(await Task.Run(()=>files.Register(chosen)));
            }else if(op=="dropFolder"){
                if(e.AdditionalObjects==null||e.AdditionalObjects.Count!=1||!(e.AdditionalObjects[0] is CoreWebView2File))throw new IOException("保存先フォルダーを1つドラッグしてください。");
                string chosen=((CoreWebView2File)e.AdditionalObjects[0]).Path;value=files.Record(await Task.Run(()=>files.Register(chosen)));
            }else if(op=="launch"){
                var root=files.Known(DesktopFiles.Text(data,"root"));value=await Launch(root,data);
            }else value=await Task.Run(()=>Operate(op,data));
            if(!IsDisposed&&!view.IsDisposed&&view.CoreWebView2!=null)view.CoreWebView2.PostWebMessageAsJson(files.Serialize(new {id=id,ok=true,value=value}));
        }catch(Exception error){if(id>0&&!IsDisposed&&!view.IsDisposed&&view.CoreWebView2!=null)try{view.CoreWebView2.PostWebMessageAsJson(files.Serialize(new {id=id,ok=false,error=new {message=error.Message,name=DesktopFiles.ErrorName(error)}}));}catch{}}
    }
    object Operate(string op,Dictionary<string,object> data){
        if(op=="reactionDeviceName")return Environment.MachineName;
        if(op=="restore")return files.Record(files.Restore());if(op=="forget"){files.Forget();return true;}
        if(op=="selectPath")return files.Record(files.Register(DesktopFiles.Text(data,"path")));
        if(op=="abortWrite"){var known=files.Known(DesktopFiles.Text(data,"root"));files.AbortWrite(known,DesktopFiles.Text(data,"writer"));return true;}
        var root=files.Get(DesktopFiles.Text(data,"root"));string path=DesktopFiles.Text(data,"path");
        switch(op){
            case "remember":files.Remember(root,!DesktopProgram.PlayerOnly);return true;
            case "sharedConnection":return files.SharedInfo(root);
            case "recoverSharedConnection":if(DesktopProgram.PlayerOnly)throw new UnauthorizedAccessException("共有先の変更はクリエイター版で行ってください。");files.RecoverShared(root,DesktopFiles.Text(data,"revision"));return true;
            case "shareConnection":if(DesktopProgram.PlayerOnly)throw new UnauthorizedAccessException("共有先の変更はクリエイター版で行ってください。");return files.Share(root,DesktopFiles.Text(data,"revision"));
            case "readPart":
                object offset,size;if(!data.TryGetValue("offset",out offset)||!(offset is int)||!data.TryGetValue("size",out size)||!(size is int))throw new InvalidDataException("読み込み位置を確認してください。");
                return files.ReadPart(root,path,(int)offset,(int)size,DesktopFiles.Text(data,"stamp"));
            case "backupDestination":
                var target = files.Get(DesktopFiles.Text(data, "target"));
                return target.Path.StartsWith(root.Path.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase);
            case "availableBytes":
                try {
                    string volume = Path.GetPathRoot(root.Path);
                    if (volume.StartsWith("\\\\", StringComparison.Ordinal)) return null;
                    return new DriveInfo(volume).AvailableFreeSpace;
                } catch (IOException) { return null; }
                  catch (UnauthorizedAccessException) { return null; }
            case "stat":return files.Stat(root,path);
            case "list":return files.List(root,path);
            case "directory":if(DesktopFiles.Flag(data,"create"))DesktopProgram.CheckPlayerWrite(path,true);files.Entry(root,path,true,DesktopFiles.Flag(data,"create"));return true;
            case "file":if(DesktopFiles.Flag(data,"create"))DesktopProgram.CheckPlayerWrite(path);files.Entry(root,path,false,DesktopFiles.Flag(data,"create"));return true;
            case "beginWrite":DesktopProgram.CheckPlayerWrite(path);return files.BeginWrite(root,path);
            case "remove":DesktopProgram.CheckPlayerWrite(path);if(DesktopProgram.PlayerOnly&&DesktopFiles.Flag(data,"recursive"))throw new UnauthorizedAccessException("フォルダーは削除できません。");files.Remove(root,path,DesktopFiles.Flag(data,"recursive"));return true;
            default:throw new UnauthorizedAccessException("この操作は許可していません。");
        }
    }
    Task<object> Launch(DesktopFiles.Root root,Dictionary<string,object> data){
        var result=new TaskCompletionSource<object>();var thread=new Thread(()=>{
            Mutex lease=null;bool held=false;Process game=null;
            try{
                files.Get(root.Token);string libraryId=PortalNative.Id(DesktopFiles.Text(data,"libraryId")),gameId=PortalNative.Id(DesktopFiles.Text(data,"gameId"));PortalNative.CheckLibrary(root.Path,libraryId);string executable=PortalNative.Executable(root.Path,DesktopFiles.Text(data,"path"),gameId);
                lease=new Mutex(false,"Local\\GamePortalNative-"+libraryId+"-"+gameId);try{held=lease.WaitOne(0);}catch(AbandonedMutexException){held=true;}if(!held)throw new IOException("このEXEゲームは起動中です。");
                game=Process.Start(new ProcessStartInfo {FileName=executable,WorkingDirectory=Path.GetDirectoryName(executable),UseShellExecute=false});if(game==null)throw new IOException("ゲームを起動できませんでした。");Interlocked.Increment(ref nativeGames);result.SetResult(new {launched=true});game.WaitForExit();
            }catch(Exception error){result.TrySetException(error);}finally{if(game!=null){game.Dispose();Interlocked.Decrement(ref nativeGames);}if(held)lease.ReleaseMutex();if(lease!=null)lease.Dispose();}
        });thread.IsBackground=true;thread.Start();return result.Task;
    }
    object PlayerWindowState(){return new {open=playerHost!=null&&!playerHost.IsDisposed,mainViewInPlayer=playerHost!=null&&view.Parent==playerHost,launcherVisible=Visible,instance=playerWindowGeneration,closePending=playerClosePending,fullscreen=playerHost!=null&&fullscreenHost==playerHost};}
    void SetPlayerFullscreen(bool active){
        if(active){if(fullscreenHost!=null)return;var target=ActiveHost;fullscreenHost=target;fullscreenBounds=target.WindowState==FormWindowState.Normal?target.Bounds:target.RestoreBounds;fullscreenBorder=target.FormBorderStyle;fullscreenState=target.WindowState;var screen=Screen.FromControl(target).Bounds;target.WindowState=FormWindowState.Normal;target.FormBorderStyle=FormBorderStyle.None;target.Bounds=screen;}
        else if(fullscreenHost!=null){var target=fullscreenHost;fullscreenHost=null;if(!target.IsDisposed){target.WindowState=FormWindowState.Normal;target.FormBorderStyle=fullscreenBorder;target.Bounds=fullscreenBounds;target.WindowState=fullscreenState;}}
    }
    void SetPlayerWindow(bool open,string title){
        if(open){
            if(playerHost==null){
                if(appFullscreen)SetPlayerFullscreen(false);
                var game=new Form {Icon=this.Icon,Width=Width,Height=Height,MinimumSize=new System.Drawing.Size(640,480),StartPosition=FormStartPosition.CenterScreen};playerHost=game;playerWindowGeneration++;
                if(testing){game.Opacity=0;game.ShowInTaskbar=false;}
                game.FormClosing+=async(sender,e)=>{if(closing||returningPlayer)return;e.Cancel=true;await RequestPlayerReturn();};
                playerNotice=new Panel {Dock=DockStyle.Fill,BackColor=System.Drawing.Color.FromArgb(14,23,39)};
                var layout=new Panel {Height=282,Width=460};
                playingTitle=new Label {AutoEllipsis=true,UseMnemonic=false,TextAlign=System.Drawing.ContentAlignment.MiddleCenter,ForeColor=System.Drawing.Color.White,Font=new System.Drawing.Font("Yu Gothic UI",30,System.Drawing.FontStyle.Bold,System.Drawing.GraphicsUnit.Pixel)};
                var hint=new Label {Text="ゲームは別のウィンドウで開いています",TextAlign=System.Drawing.ContentAlignment.MiddleCenter,ForeColor=System.Drawing.Color.FromArgb(194,211,227),Font=new System.Drawing.Font("Yu Gothic UI",18,System.Drawing.GraphicsUnit.Pixel)};
                var focus=new Button {Text="▶  プレイ画面に戻る",BackColor=System.Drawing.Color.FromArgb(116,230,211),ForeColor=playerNotice.BackColor};
                var back=new Button {Text="←  ゲームを終了して一覧へ",BackColor=System.Drawing.Color.FromArgb(38,55,77),ForeColor=System.Drawing.Color.White};
                foreach(var button in new[]{focus,back}){
                    button.FlatStyle=FlatStyle.Flat;button.FlatAppearance.BorderSize=0;
                    button.Font=new System.Drawing.Font("Yu Gothic UI",24,System.Drawing.FontStyle.Bold,System.Drawing.GraphicsUnit.Pixel);
                }
                focus.Click+=(sender,e)=>{if(playerHost!=null){if(playerHost.WindowState==FormWindowState.Minimized)playerHost.WindowState=FormWindowState.Normal;playerHost.Activate();view.Focus();}};
                back.Click+=async(sender,e)=>{await RequestPlayerReturn();};
                layout.Controls.AddRange(new Control[]{playingTitle,hint,focus,back});
                var notice=playerNotice;var heading=playingTitle;
                Action center=()=>{
                    var width=Math.Min(460,Math.Max(1,notice.ClientSize.Width-32));
                    layout.SetBounds((notice.ClientSize.Width-width)/2,Math.Max(0,(notice.ClientSize.Height-layout.Height)/2),width,282);
                    heading.SetBounds(0,0,width,50);hint.SetBounds(0,52,width,36);
                    focus.SetBounds(0,112,width,76);back.SetBounds(0,204,width,76);
                };
                notice.Controls.Add(layout);notice.Resize+=(sender,e)=>center();center();
                Controls.Add(playerNotice);game.Controls.Add(view);view.Dock=DockStyle.Fill;playerNotice.BringToFront();game.Show();if(appFullscreen)SetPlayerFullscreen(true);view.Focus();
            }
            playerHost.Text=String.IsNullOrWhiteSpace(title)?"GAME PORTAL — ゲーム":"GAME PORTAL — "+new String(title.Where(c=>!Char.IsControl(c)).Take(160).ToArray());
            playingTitle.Text=String.IsNullOrWhiteSpace(title)?"プレイ中":playerHost.Text.Substring("GAME PORTAL — ".Length);
        }else if(playerHost!=null){
            SetPlayerFullscreen(false);var game=playerHost;returningPlayer=true;
            try{
                // A minimized launcher or a hidden game can leave the WebView
                // compositor hidden after reparenting. Keep the live document.
                if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
                view.Hide();
                try{
                    Controls.Add(view);view.Dock=DockStyle.Fill;view.BringToFront();playerHost=null;
                    if(appFullscreen)SetPlayerFullscreen(true);
                    if(playerNotice!=null){Controls.Remove(playerNotice);playerNotice.Dispose();playerNotice=null;playingTitle=null;}
                    game.Close();game.Dispose();
                }finally{view.Show();}
                Activate();view.Focus();
                int generation=playerWindowGeneration;
                BeginInvoke(new Action(()=>{
                    if(IsDisposed||closing||view.IsDisposed||view.Parent!=this||playerHost!=null||generation!=playerWindowGeneration)return;
                    PerformLayout();view.Refresh();
                }));
            }
            finally{returningPlayer=false;}
        }
    }
    async Task RequestPlayerReturn(){
        if(playerHost==null||playerClosePending||closing)return;playerClosePending=true;
        try{
            playerHost.Activate();if(files.HasWriters){playerClosePending=false;MessageBox.Show(ActiveHost,"保存処理中です。完了してから一覧へ戻ってください。","GAME PORTAL");return;}
            int generation=++playerCloseGeneration;
            if(playerCloseTimer==null){playerCloseTimer=new System.Windows.Forms.Timer {Interval=15000};playerCloseTimer.Tick+=(sender,e)=>{playerCloseTimer.Stop();playerClosePending=false;};}playerCloseTimer.Stop();playerCloseTimer.Start();
            await view.CoreWebView2.ExecuteScriptAsync("Promise.resolve(window.gamePortalReturnToLibrary?.()).finally(()=>chrome.webview.postMessage({id:2147483645,op:'playerCloseSettled',generation:"+generation+"}))");
        }
        catch(Exception error){playerClosePending=false;if(playerCloseTimer!=null)playerCloseTimer.Stop();MessageBox.Show(ActiveHost,"ゲーム一覧へ戻れませんでした。プレイ画面の保存状態を確認してください。\n"+error.Message,"GAME PORTAL");}
    }
    bool closing,closePending;
    int closeGeneration;
    readonly System.Windows.Forms.Timer closeTimer=new System.Windows.Forms.Timer {Interval=15000};
    void CloseTimeout(object sender,EventArgs e){
        closeTimer.Stop();
        if(!closePending)return;
        closePending=false;
        MessageBox.Show(ActiveHost,"終了確認に時間がかかっています。保存状態を確認してからもう一度閉じてください。","GAME PORTAL");
    }
    async void OnClosing(object sender,FormClosingEventArgs e){
        if(closing||view.CoreWebView2==null)return;
        e.Cancel=true;
        if(closePending)return;
        if(files.HasWriters){
            // A short reaction write may be closing its file as the user exits.
            closePending=true;
            try{for(int i=0;i<20&&files.HasWriters;i++)await System.Threading.Tasks.Task.Delay(25);}
            finally{closePending=false;}
            if(IsDisposed||closing)return;
            if(files.HasWriters){MessageBox.Show(ActiveHost,"保存処理中です。完了してから閉じてください。","GAME PORTAL");return;}
        }
        if(nativeGames>0){MessageBox.Show(ActiveHost,"起動中のEXEゲームを終了してから閉じてください。","GAME PORTAL");return;}if(closePending)return;closePending=true;
        int ticket=++closeGeneration;
        closeTimer.Start();
        try{
            await view.CoreWebView2.ExecuteScriptAsync("(async()=>{let allowed=false;try{allowed=await window.desktopCanClose();}finally{chrome.webview.postMessage({id:2147483647,op:'closeReady',generation:"+ticket+",allowed});}})()");
        }catch{
            if(!closePending||ticket!=closeGeneration)return;
            closeTimer.Stop();closePending=false;
            if(!files.HasWriters&&nativeGames==0&&MessageBox.Show(ActiveHost,"画面の保存状態を確認できません。未保存の入力は失われます。終了しますか？","GAME PORTAL",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes){closing=true;Close();}}
    }
}
