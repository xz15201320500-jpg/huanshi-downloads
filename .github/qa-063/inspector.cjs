async function mainInspector() {
  const [target] = await (await fetch('http://127.0.0.1:9322/json/list')).json()
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  let sequence=0
  async function evaluate(expression) {
    const id=++sequence
    return new Promise((resolve,reject)=>{
      const receive=({data})=>{
        const reply=JSON.parse(data)
        if(reply.id!==id)return
        socket.removeEventListener('message',receive)
        if(reply.error || reply.result.exceptionDetails) {
          reject(new Error(reply.result?.exceptionDetails?.exception?.description || JSON.stringify(reply.error)))
        } else resolve(reply.result.result.value)
      }
      socket.addEventListener('message',receive)
      socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}))
    })
  }
  return {evaluate,socket}
}

module.exports=mainInspector
