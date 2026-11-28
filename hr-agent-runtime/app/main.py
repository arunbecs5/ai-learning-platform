import os, httpx
from fastapi import FastAPI
from pydantic import BaseModel
API=os.getenv("API_BASE_URL","http://localhost:8000")
app=FastAPI(title="HR Agent Runtime")
class Chat(BaseModel):
    question:str
    employee_code:str="EMP0002"
    user_email:str="employee@demo.local"
@app.get("/health")
async def health(): return {"status":"ok","runtime":"agent-runtime"}
@app.post("/chat")
async def chat(req:Chat):
    async with httpx.AsyncClient(timeout=45) as c:
        r=await c.post(API+"/api/chat",json=req.model_dump())
        r.raise_for_status()
        return r.json()
