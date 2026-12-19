# 成员 A：数据结构与算法模块（纯 C++17，无 UI / 网络依赖）
add_library(maze_algo STATIC
    src/MazeMap.cpp
    src/BFSFinder.cpp
    src/DFSFinder.cpp
    src/MazeGenerator.cpp
    src/LevelTree.cpp
)

target_include_directories(maze_algo PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

# 成员 A 独立控制台演示与单元测试程序
add_executable(demo_algo_cli
    tests/demo_algo_cli.cpp
)
target_link_libraries(demo_algo_cli PRIVATE maze_algo)
