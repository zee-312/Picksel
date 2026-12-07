# Start Picksel FastAPI Backend locally (127.0.0.1:8000)
Set-Location $PSScriptRoot
& ".\.venv\Scripts\python.exe" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
