# 成员 C：网络通信与成绩持久化模块（纯 C++17 + WinSock2）
add_library(maze_net_store STATIC
    src/Message.cpp
    src/RecordStore.cpp
    src/GameServer.cpp
    src/NetClient.cpp
)

target_include_directories(maze_net_store PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

# 链接成员 A 的 MazeMap 用于服务端加载与校验地图
target_link_libraries(maze_net_store PUBLIC maze_algo)

if(WIN32)
    target_link_libraries(maze_net_store PUBLIC ws2_32)
endif()

# 独立 TCP 联机服务端可执行程序
add_executable(maze_server
    src/server_main.cpp
)
target_link_libraries(maze_server PRIVATE maze_net_store)

# 成员 C 独立网络协议、服务端并发与成绩存储自动化自测程序
add_executable(demo_net_cli
    tests/demo_net_cli.cpp
)
target_link_libraries(demo_net_cli PRIVATE maze_net_store)
