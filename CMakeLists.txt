cmake_minimum_required(VERSION 3.16)
project(MazeBattleSystem VERSION 1.0.0 LANGUAGES CXX)

# 统一使用 C++17 标准，禁用非标准扩展以确保 MSVC 与 MinGW g++ 行为一致
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# 跨编译器（MSVC Visual Studio / MinGW g++）编码与警告配置
if(MSVC)
    # /utf-8 同时设置源字符集与执行字符集为 UTF-8，彻底消除中文编码乱码与 C4819 警告
    add_compile_options(/utf-8 /W4)
    add_compile_definitions(_CRT_SECURE_NO_WARNINGS NOMINMAX WIN32_LEAN_AND_MEAN)
else()
    add_compile_options(-finput-charset=UTF-8 -fexec-charset=UTF-8 -Wall -Wextra)
    if(WIN32)
        add_compile_definitions(NOMINMAX WIN32_LEAN_AND_MEAN)
    endif()
endif()

# 可选：MinGW 下默认静态链接运行库，确保跨机零依赖部署
option(MAZE_STATIC_RUNTIME "Static link C++ runtime under MinGW for portable deployment" ON)
if(MINGW AND MAZE_STATIC_RUNTIME)
    add_link_options(-static -static-libgcc -static-libstdc++)
endif()

# 统一输出目录，便于 Visual Studio 与命令行调试
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin")
set(CMAKE_ARCHIVE_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/lib")
set(CMAKE_LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin")

# ==============================================================================
# 三人平行协作模块化构建
#   1. modules/member_a_algo      : 成员 A - 数据结构与算法静态库 + 独立 CLI 演示
#   2. modules/member_c_net_store : 成员 C - TCP 网络与持久化静态库 + 服务端 + CLI 联调
#   3. modules/member_b_frontend  : 成员 B - 现代 HTML5 Canvas 前端（静态资源）
#   4. integration                : 三人联合集成 - GameController + 本地桥接客户端
# ==============================================================================

if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/modules/member_a_algo/CMakeLists.txt")
    add_subdirectory(modules/member_a_algo)
endif()

if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/modules/member_c_net_store/CMakeLists.txt")
    add_subdirectory(modules/member_c_net_store)
endif()

if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/integration/CMakeLists.txt")
    add_subdirectory(integration)
endif()
