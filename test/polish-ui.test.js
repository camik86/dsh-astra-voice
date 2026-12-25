import test from 'node:test'
import assert from 'node:assert/strict'
import {VoiceDraft} from '../src/draft.js'
import {offer,spokenCase} from '../src/polish.js'
function fixture(input='嗯，我想试试 G E M I N I', modelLabel='') {
  let text='前后',rev=1,state
  const calls=[], response=Promise.withResolvers()
  const voice=new VoiceDraft({captureInsertion:()=>({end:1,draftRev:rev}),insertText(value,span){
    if(span.draftRev!==rev)return false
    text=text.slice(0,span.start)+value+text.slice(span.end);rev++;return true
  }})
  voice.write(input)
  const item=offer({id:'s',allowed:true},voice,{call:async(path,op,data)=>{
    calls.push({op,data});return op==='polish'?response.promise:{ok:true}
  }},s=>{state=s},false,modelLabel)
  item.open()
  return {item,calls,response,get text(){return text},get state(){return state},edit(){rev++;text='手动编辑'}}
}
test('the configured route label is carried into the preview state',()=>{
  const s=fixture(undefined,'configured-provider/configured-model')
  assert.equal(s.state.polish,'ready');assert.equal(s.state.polishModel,'configured-provider/configured-model')
})
test('no automatic call; only dictation is sent, preview before applying, restore original',async()=>{
  const s=fixture(), original=s.text
  assert.equal(s.calls.length,0)
  const first=s.item.act('correct');await s.item.act('tidy')
  assert.equal(s.calls.length,1)
  assert.deepEqual(s.calls[0].data,{sessionId:'s',job:s.calls[0].data.job,mode:'correct',text:original.slice(1,-1)})
  s.response.resolve({ok:true,value:{text:'嗯，我想试试 Gemini。'}});await first
  assert.equal(s.state.polish,'preview');assert.equal(s.text,original)
  await s.item.act('apply');assert.equal(s.text,'前嗯，我想试试 Gemini。后')
  await s.item.act('undo');assert.equal(s.text,original)
})
test('cancel, edit and dispose all invalidate late suggestions',async()=>{
  for(const action of ['cancel','edit','dispose']){
    const s=fixture(), first=s.item.act('tidy')
    if(action==='edit')s.edit();else if(action==='dispose')s.item.dispose();else await s.item.act('cancel')
    const original=s.text
    s.response.resolve({ok:true,value:{text:'late'}});await first;await s.item.act('apply')
    assert.equal(s.text,original);assert.equal(s.state.candidate,undefined)
    if(action!=='edit')assert.equal(s.calls[1].op,'cancelPolish')
  }
})
test('service failures keep source text; long input stays local',async()=>{
  const s=fixture(), original=s.text
  s.response.resolve({ok:false,error:{code:'timeout'}});await s.item.act('correct')
  assert.equal(s.state.error,'slowAI');assert.equal(s.text,original)
  const long=fixture('文'.repeat(4001));await long.item.act('tidy')
  assert.equal(long.calls.length,0);assert.equal(long.state.error,'aiLong')
})
test('spoken filename correction preserves tone and extension, previews locally and is reversible',async()=>{
  const prefix='归档之，然后顺便广播一下，告诉大家你整理了文件，然后写了新文件啥的。要把几个手册的目录给写到那个'
  const raw=prefix+'agents.md。这几个字母是大写的。'
  const s=fixture(raw);await s.item.act('correct')
  assert.equal(s.calls.length,0);assert.equal(s.state.candidate,prefix+'AGENTS.md。')
  assert.equal(s.text,'前'+raw+'后');await s.item.act('apply');assert.equal(s.text,'前'+prefix+'AGENTS.md。后')
  await s.item.act('undo');assert.equal(s.text,'前'+raw+'后')
  assert.equal(spokenCase('NOTES.TXT，这几个字母改成小写。'),'notes.TXT。')
  for(const sample of ['请解释“agents.md。这几个字母是大写的。”','agents.md。这几个字母是大写的吗？','agents.md。这几个字母是大写的，所以不一样。'])assert.equal(spokenCase(sample),sample)
})
