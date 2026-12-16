cmake_minimum_required(VERSION 3.5.0)
project(hmclash_napi)

set(NATIVERENDER_ROOT_PATH ${CMAKE_CURRENT_SOURCE_DIR})
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(DEFINED PACKAGE_FIND_FILE)
  include(${PACKAGE_FIND_FILE})
endif()

include_directories(${NATIVERENDER_ROOT_PATH} ${NATIVERENDER_ROOT_PATH}/include)

# Rust 内核静态库（node scripts/build-kernel.mjs 产出）。
set(KERNEL_LIB
  "${CMAKE_CURRENT_SOURCE_DIR}/../../../../kernel/target/aarch64-unknown-linux-ohos/release/libhmclash_kernel.a")
if(NOT EXISTS "${KERNEL_LIB}")
  message(FATAL_ERROR
    "Missing Rust kernel library: ${KERNEL_LIB}. Run `npm run build:kernel` first.")
endif()

add_library(hmclash_napi SHARED napi_bridge.cpp)
target_link_libraries(hmclash_napi PUBLIC libace_napi.z.so ${KERNEL_LIB} c++ dl m)
