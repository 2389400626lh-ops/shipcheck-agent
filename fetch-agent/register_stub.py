import os
from dotenv import load_dotenv
from uagents import Agent

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))
seed = os.getenv("AGENT_SEED", "").strip()
name = os.getenv("AGENT_NAME", "shipcheck-agent").strip()
agent = Agent(name=name, seed=seed)
print(f"AGENT_NAME={name}")
print(f"AGENT_ADDRESS={agent.address}")
print(f"AGENTVERSE_PROFILE=https://agentverse.ai/agents/details/{agent.address}/profile")
