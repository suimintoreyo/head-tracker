# TrackIR の読み口

opentrack 2026.1.0 の Windows ポータブル版から、使うファイルをそのまま取り出した。公式配布物は ZIP ではなく 7z。

- 配布元。 [opentrack 2026.1.0](https://github.com/opentrack/opentrack/releases/tag/opentrack-2026.1.0)
- 配布ファイル。 [opentrack-2026.1.0-win32-portable.7z](https://github.com/opentrack/opentrack/releases/download/opentrack-2026.1.0/opentrack-2026.1.0-win32-portable.7z)
- 7z の SHA-256 は `92ed738f863d5a46c0a4518bc81ceb71c778804cb66b2108eee34c9962d71813`。手元で計算し、GitHub Releases の値と照合した。
- `install/modules/` から `NPClient.dll`・`NPClient64.dll`・`freetrackclient.dll`・`freetrackclient64.dll`・`TrackIR.exe`。実行ファイルは、TrackIR のプロセスがあるか確かめるゲーム向けのダミー。
- `install/doc/settings/` から `facetracknoir supported games.csv`。ゲーム ID・ゲーム名・暗号の表が入っている。
- 照合したソース。 [proto-ft](https://github.com/opentrack/opentrack/blob/opentrack-2026.1.0/proto-ft/ftnoir_protocol_ft.cpp)・[FTHeap の宣言](https://github.com/opentrack/opentrack/blob/opentrack-2026.1.0/freetrackclient/fttypes.h)・[ゲーム表の読み方](https://github.com/opentrack/opentrack/blob/opentrack-2026.1.0/csv/csv.cpp)

`LICENSE` に、配布物に入っている opentrack 本体と FaceTrackNoIR の許諾文、および読み口のソースに付いた出典表記を載せた。opentrack 本体と FaceTrackNoIR の許諾は、著作権表示と許諾文の保持を求める ISC 形式の文面。
