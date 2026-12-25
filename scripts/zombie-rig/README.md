# 殭屍細緻動作（骨架）
- `src/`：每種殭屍的底圖（跨步姿勢，四肢分開）。
- `rig.py <種類>`：在 `R` 標好關節（816 格座標）後，輸出走路 16、撲咬 10、倒地 12、待機 8 格。環境變數 `S` 為工作資料夾，底圖放在 `$S/pose/`。
- `cmpvid.py <種類>`：新舊對照影片。`posebake.py`：去背與 5 格動作圖。
- 需要 Python 套件：numpy、scipy、opencv-python-headless、Pillow。
- `rig.py` 會另外輸出 `$S/fine/<種類>.webp`，複製到 `src/assets/zombies/fine/` 並加入 `zombieArt.js` 的 `ZOMBIE_FINE`。
- 進度：已完成 8 種；攀爬者、夜魔、破壞者待重畫底圖後製作。
