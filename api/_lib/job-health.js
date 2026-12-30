// Best effort. Never forward response payloads or customer identifiers to the recorder.
module.exports = function jobResponse(sb,res,job) {
  return async function finish(status,body,partial=false){
    const outcome=status>=400 || !body.ok ? 'failed' :
      partial || body.errors>0 ? 'partial' : body.skipped ? 'skipped' : 'ok';
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),1200);
    try{
      const result=await sb.rpc('pb_record_job',{p_job:job,p_outcome:outcome}).abortSignal(controller.signal);
      if(result.error)throw result.error;
    }catch(_){
      console.warn('[job-health] Recording unavailable:',job);
    }finally{clearTimeout(timer);}
    return res.status(status).json(body);
  };
};
