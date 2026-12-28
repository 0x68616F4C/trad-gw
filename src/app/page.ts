import type {Term} from "../term";

type Run=Parameters<Term["text"]>[1][number];
type Hit={row:number;left:number;right:number;press:()=>void};
const width=Bun.stringWidth;
const segments=new Intl.Segmenter("zh",{granularity:"grapheme"});
const split=(s:string)=>Array.from(segments.segment(s),x=>x.segment);

export function human(e:unknown){
  return (e instanceof Error?e.message:String(e)).replace(/^(Error: )+/,"")
    .replace(/用 (find 或 draft|find|draft) /g,"在「已有行情」里")
    .replace("请先用 propose 申请","请先在「已有行情」启用模块，申请");
}

export class Editor {
  chars:string[]=[];
  pos=0;
  get text(){return this.chars.join("")}
  set text(s:string){this.chars=split(s);this.pos=this.chars.length}
  insert(s:string){
    const add=split(s.replace(/[\p{Cc}\p{Cf}]/gu," ").slice(0,2000)).slice(0,2000-this.chars.length);
    this.chars.splice(this.pos,0,...add);
    this.pos+=add.length;
  }
  key(k:string){
    if(k==="\x1b[D") this.pos=Math.max(0,this.pos-1);
    else if(k==="\x1b[C") this.pos=Math.min(this.chars.length,this.pos+1);
    else if(k==="\x01"||k==="\x1b[H") this.pos=0;
    else if(k==="\x05"||k==="\x1b[F") this.pos=this.chars.length;
    else if(k==="\x15") this.text="";
    else if(k==="\x1b[3~") this.chars.splice(this.pos,1);
    else if(k==="\x7f"||k==="\b"){if(this.pos)this.chars.splice(--this.pos,1)}
    else if(!/\p{Cc}/u.test(k)) this.insert(k);
  }
}

export class Page {
  focus=0;
  scroll=0;
  editor?:Editor;
  private rows:Run[][]=[];
  private expanded="";
  private reading?:number;
  private hits:Hit[]=[];
  private previous:string[]=[];
  private body=0;
  private current=0;
  private offsets:{row:number;col:number}[]=[];
  private fieldIndex=-1;
  private cursor=0;
  private margin=0;
  private cols=0;
  private action?:()=>void;
  private titleRow=0;
  accent="";
  muted="";
  warn="";
  private ink="";
  constructor(private term:Term){}
  begin(title:string,action?:()=>void){
    const {cols}=this.term.size();
    this.cols=Math.max(10,Math.min(cols-4,76));
    this.margin=Math.max(0,Math.floor((cols-this.cols)/2));
    const dark=this.term.look().dark;
    this.accent=dark?"#69ddc7":"#00695c";
    this.muted=dark?"#a3afc2":"#536275";
    this.warn=dark?"#ffbe82":"#a73b16";
    this.ink=dark?"#0b2827":"#ffffff";
    this.fieldIndex=-1;this.rows=[];this.hits=[];this.cursor=0;
    for(let i=0;i<Math.max(1,Math.floor((this.term.size().rows-20)/4));i++)this.line();
    this.titleRow=this.rows.length;
    const gap=this.cols-6-width(title)-6;
    this.action=gap>0?action:undefined;
    this.line([{s:"GW    ",bold:true,fg:this.accent},{s:title,bold:true},
      {s:this.action?" ".repeat(gap)+"S 设置":"",fg:this.accent}]);
    this.line([{s:"─".repeat(this.cols),fg:this.muted}]);
  }
  line(runs:Run[]=[]){this.rows.push([{s:" ".repeat(this.margin)},...runs])}
  private *wrap(s:string,cols=this.cols){
    let line="",n=0;
    for(const {segment:a} of segments.segment(s)){
      if(n+width(a)>cols){yield line;line="";n=0}
      n+=width(a);line+=a;
    }
    yield line;
  }
  note(s:string,fg?:string,bold=false){
    for(const line of this.wrap(s))this.line([{s:line,fg,bold}]);
  }
  warning(name:string,text:string){
    const clean=text.replace(/[\p{Cc}\p{Cf}]/gu," ");
    const lines=this.wrap(clean);
    const first=lines.next().value!;
    const second=lines.next().value;
    if(second===undefined||lines.next().done)return this.note(clean,this.warn);
    const key=name+"\n"+text;
    const open=this.expanded===key;
    const left=this.cols-6;
    const focus=this.focus===this.hits.length;
    this.hits.push({row:this.rows.length,left,right:this.cols,press:()=>{this.expanded=open?"":key}});
    const head=this.wrap(first,left-1).next().value!;
    this.line([{s:head+" ".repeat(left-width(head)),fg:this.warn},
      {s:open?" 收起 ":" 展开 ",fg:this.accent,bold:focus,under:focus}]);
    const rest=clean.slice(head.length);
    if(open)this.note(rest,this.warn);
    else this.note(this.wrap(rest,this.cols-1).next().value+"…",this.warn);
  }
  buttons(label:string,items:string[],selected:number,choose:(i:number)=>void,hint=""){
    let left=label?10:0;
    const initial=left;
    this.line(label?[{s:label+" ".repeat(10-width(label)),fg:this.muted}]:[]);
    for(const [i,item] of items.entries()){
      let text=item;
      if(width(text)+2>this.cols-initial){
        text="";
        for(const ch of split(item)){
          if(width(text)+width(ch)+3>this.cols-initial)break;
          text+=ch;
        }
        text+="…";
      }
      const w=width(text)+2;
      if(left+w>this.cols && left>initial){
        left=initial;
        this.line([{s:" ".repeat(left)}]);
      }
      const focus=this.focus===this.hits.length && !this.editor;
      this.hits.push({row:this.rows.length-1,left,right:left+w,press:()=>choose(i)});
      this.rows.at(-1)!.push({s:" "+text+" ",bold:focus||selected===i,under:focus,
        bg:selected===i?this.accent:undefined,fg:selected===i?this.ink:focus?this.accent:undefined},{s:" "});
      left+=w+1;
      if(i===0&&hint){
        const s=hint+"   ";
        if(left+width(s)<=this.cols){
          this.rows.at(-1)!.push({s,fg:this.muted});
          left+=width(s);
        }else this.note(hint,this.muted);
      }
    }
  }
  field(e:Editor){
    const editing=this.editor===e, index=this.hits.length;
    this.fieldIndex=index;
    let left=0;
    this.line();
    const start=this.rows.length-1;
    this.offsets=[];
    const letters=[...e.chars," "];
    for(const [i,a] of letters.entries()){
      if(left+width(a)>this.cols){this.line();left=0}
      this.offsets.push({row:this.rows.length-1,col:left});
      const cursor=editing && i===e.pos;
      if(cursor)this.cursor=this.rows.length-1;
      const row=this.rows.at(-1)!;
      if(cursor)row.push({s:a,fg:this.ink,bg:this.accent});
      else if(left===0 || row.at(-1)?.bg)row.push({s:a,fg:!editing&&index===this.focus?this.accent:undefined});
      else row.at(-1)!.s+=a;
      left+=width(a);
    }
    this.hits.push({row:start,left:0,right:this.cols,press:()=>{this.editor=e}});
    this.current=this.rows.length-1;
  }
  click(x:number,y:number,lastOnly=false){
    const {cell}=this.term.size();
    const col=Math.floor(x/cell.w)-this.margin,row=Math.floor(y/cell.h)+this.scroll;
    if(row>=this.body+this.scroll)return;
    if(row===this.titleRow&&col>=this.cols-6&&col<this.cols&&this.action)return this.action();
    const index=this.hits.findIndex((h,i)=>row>=h.row && row<=(i===this.fieldIndex?this.current:h.row)
      && col>=h.left && col<h.right);
    if(index<0||lastOnly&&index!==this.hits.length-1)return;
    this.editor=undefined;
    this.focus=index;
    this.reading=undefined;
    this.press();
    const editor=this.editor as Editor|undefined;
    if(editor)editor.pos=this.offsets.findLastIndex(p=>p.row<row||p.row===row&&p.col<=col);
  }
  get last(){return this.focus===this.hits.length-1}
  press(){
    if(this.reading!==undefined){this.reading=undefined;return}
    this.hits[this.focus]?.press();
  }
  move(by:number){
    const n=this.hits.length;
    if(!n||!by)return;
    const next=this.focus+by;
    const target=this.hits[next]?.row??(by>0?this.rows.length-1:0);
    // 报错可能比整屏还长，翻到下一项前先让中间的文字可见。
    const edge=this.scroll+(by>0?this.body-1:0);
    const distance=(target-edge)*by;
    const step=Math.max(1,this.body-2);
    if(distance>step||distance>0&&!this.hits[next]){
      this.reading=edge+by*Math.min(step,distance);
      return;
    }
    this.reading=undefined;
    this.focus=(next+n)%n;
  }
  end(message:string,hint:string){
    const {rows}=this.term.size();
    const footer=this.rows.length;
    this.note(message.slice(0,150),this.warn);
    this.note(hint,this.muted);
    const bottom=this.rows.splice(footer);
    const available=Math.max(1,Math.min(rows-bottom.length,this.rows.length+1));
    this.body=available;
    this.focus=Math.min(this.focus,Math.max(0,this.hits.length-1));
    const at=Math.min(this.rows.length-1,this.cursor||(this.reading??this.hits[this.focus]?.row??0));
    this.scroll=Math.max(0,Math.min(this.rows.length-available,at,Math.max(this.scroll,at-available+1)));
    if(this.scroll+available<this.rows.length){
      const last=bottom.at(-1)!.at(-1)!;
      const text=last.s+"   ↓ 下翻";
      last.s=width(text)<=this.cols?text:"↓ 下翻";
    }
    for(let i=0;i<rows;i++){
      const line=(i>=available?bottom[i-available]:this.rows[i+this.scroll])??[];
      const key=JSON.stringify(line);
      if(this.previous[i]!==key)this.term.text(i+1,line);
      this.previous[i]=key;
    }
    this.previous.length=rows;
  }
}
