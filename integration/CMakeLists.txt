# 三人联合集成层：整合 maze_algo + maze_net_store + 本地桥接前端，生成最终客户端 maze_client
add_executable(maze_client
    src/GameController.cpp
    src/LocalBridgeServer.cpp
    src/client_main.cpp
)

target_include_directories(maze_client PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(maze_client PRIVATE
    maze_algo
    maze_net_store
)

if(WIN32)
    target_link_libraries(maze_client PRIVATE ws2_32 shell32)
endif()
