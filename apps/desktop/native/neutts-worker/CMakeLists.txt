cmake_minimum_required(VERSION 3.20)

project(neutts-worker LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Zero-telemetry build is a product invariant (LAWS/VOICE.md). Callers cannot
# turn this off: the cache value is forced to -1, matching upstream runtime's
# NEUTTS_TELEMETRY_DEFAULT contract.
set(NEUTTS_TELEMETRY_DEFAULT "-1" CACHE STRING "Compile NeuTTS telemetry out (-1)" FORCE)

# Where the `neuphonic/neutts` runtime (`libneutts` + headers) lives. Point this
# at the checked-out runtime directory when building the packaged worker:
#   cmake -S . -B build -DNEUTTS_RUNTIME_DIR=C:/src/neutts/runtime
set(NEUTTS_RUNTIME_DIR "" CACHE PATH "Path to neuphonic/neutts/runtime")

if(NOT NEUTTS_RUNTIME_DIR)
  find_path(
    NEUTTS_RUNTIME_INCLUDE_DIR
    NAMES neutts.h
    PATH_SUFFIXES include runtime/include
  )
  find_library(
    NEUTTS_RUNTIME_LIBRARY
    NAMES neutts libneutts
    PATH_SUFFIXES lib runtime/lib runtime/build
  )
else()
  find_path(
    NEUTTS_RUNTIME_INCLUDE_DIR
    NAMES neutts.h
    PATHS "${NEUTTS_RUNTIME_DIR}"
    PATH_SUFFIXES include runtime/include .
    NO_DEFAULT_PATH
  )
  find_library(
    NEUTTS_RUNTIME_LIBRARY
    NAMES neutts libneutts
    PATHS "${NEUTTS_RUNTIME_DIR}"
    PATH_SUFFIXES lib runtime/lib build Release
  )
endif()

if(NOT NEUTTS_RUNTIME_INCLUDE_DIR OR NOT NEUTTS_RUNTIME_LIBRARY)
  message(
    FATAL_ERROR
      "libneutts not found. Pass -DNEUTTS_RUNTIME_DIR=<path to neuphonic/neutts/runtime> "
      "or install the runtime headers/library on the search path."
  )
endif()

# Static CRT on Windows: the packaged app ships no MSVC/Clang redistributable
# and `neutts-worker.exe` must run beside app.asar with nothing else installed.
# Build with the ClangCL toolset (-T ClangCL) so the binary matches the rest of
# the desktop toolchain.
if(WIN32)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded")
endif()

find_package(Threads REQUIRED)

add_library(neutts_runtime UNKNOWN IMPORTED)
set_target_properties(
  neutts_runtime PROPERTIES
  IMPORTED_LOCATION "${NEUTTS_RUNTIME_LIBRARY}"
  INTERFACE_INCLUDE_DIRECTORIES "${NEUTTS_RUNTIME_INCLUDE_DIR}"
)

if(NOT WIN32)
  # Static archive on Linux/macOS. ggml's threads and maths are part of the
  # runtime archive.
  set_target_properties(
    neutts_runtime PROPERTIES
    INTERFACE_LINK_LIBRARIES "Threads::Threads;m"
  )
endif()

add_executable(neutts-worker neutts-worker.cpp)
target_link_libraries(neutts-worker PRIVATE neutts_runtime)

# Hard-code the runtime's telemetry default to -1 (disabled) in the translation
# unit as well, so a runtime header that honours the macro still compiles
# telemetry off even if the archive was built with its default.
target_compile_definitions(neutts-worker PRIVATE NEUTTS_TELEMETRY_DEFAULT=-1)

if(WIN32)
  target_compile_options(neutts-worker PRIVATE /W4)
  # /MT (static CRT) is selected by CMAKE_MSVC_RUNTIME_LIBRARY above; make the
  # intent explicit for generators that ignore the property.
  target_link_options(neutts-worker PRIVATE /MT)
else()
  target_compile_options(neutts-worker PRIVATE -Wall -Wextra -Wpedantic)
endif()

# Ship the binary alone beside the runtime data; Release is the only supported
# configuration for the packaged worker.
set_target_properties(neutts-worker PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
)
