cmake_minimum_required(VERSION 3.22)

if(APPLE)
    set(CMAKE_OSX_DEPLOYMENT_TARGET "12.0" CACHE STRING "Minimum macOS deployment version")
    set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "Build Universal Binary for macOS")
endif()

project(StageOn VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

include(FetchContent)

FetchContent_Declare(
    JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG 8.0.13
    GIT_SHALLOW TRUE
)

FetchContent_Declare(
    stb
    GIT_REPOSITORY https://github.com/nothings/stb.git
    GIT_TAG 21866938dc8288aec83f31bb02e655a0d3847cd7
)

FetchContent_MakeAvailable(JUCE stb)

if(NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/webui.zip")
    message(FATAL_ERROR "native-juce/webui.zip not found. Build the React frontend (npm run build) and zip dist/ into native-juce/webui.zip before configuring CMake.")
endif()

juce_add_binary_data(StageOnWebUI
    SOURCES
        webui.zip
)
set_target_properties(StageOnWebUI PROPERTIES POSITION_INDEPENDENT_CODE TRUE)

set(STAGEON_FORMATS Standalone VST3)
if(APPLE)
    list(APPEND STAGEON_FORMATS AU)
endif()

set(STAGEON_EXTRA_PLUGIN_ARGS)
if(WIN32)
    list(APPEND STAGEON_EXTRA_PLUGIN_ARGS NEEDS_WEBVIEW2 TRUE)
endif()

juce_add_plugin(StageOn
    COMPANY_NAME "StageOn"
    PLUGIN_MANUFACTURER_CODE StOn
    PLUGIN_CODE StgO
    BUNDLE_ID "com.stageon.workstation"
    IS_SYNTH TRUE
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT FALSE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS TRUE
    NEEDS_WEB_BROWSER TRUE
    COPY_PLUGIN_AFTER_BUILD FALSE
    FORMATS ${STAGEON_FORMATS}
    PRODUCT_NAME "Stage On"
    ICON_BIG "${CMAKE_CURRENT_SOURCE_DIR}/Resources/icon_big.png"
    ICON_SMALL "${CMAKE_CURRENT_SOURCE_DIR}/Resources/icon_small.png"
    ${STAGEON_EXTRA_PLUGIN_ARGS}
)

target_sources(StageOn
    PRIVATE
        Source/PluginProcessor.h
        Source/PluginProcessor.cpp
        Source/PluginEditor.h
        Source/PluginEditor.cpp
        Source/SampleEngine.h
        Source/SampleEngine.cpp
        Source/SoundFontLoader.h
        Source/SoundFontLoader.cpp
        Source/Sf2Engine.h
        Source/Sf2Engine.cpp
        Source/NordBankDecoder.h
        Source/NordBankDecoder.cpp
        Source/NordCbinLoader.h
        Source/NordCbinLoader.cpp
        Source/PluginHostRack.h
        Source/PluginHostRack.cpp
        Source/StandaloneAudioHooks.h
        Source/stb_vorbis_impl.c
)

if(MSVC)
    set_source_files_properties(Source/stb_vorbis_impl.c PROPERTIES COMPILE_OPTIONS "/W0")
    target_compile_options(StageOn PRIVATE /WX- /utf-8)
else()
    set_source_files_properties(Source/stb_vorbis_impl.c PROPERTIES COMPILE_OPTIONS "-w")
endif()

target_include_directories(StageOn
    PRIVATE
        Source
        "${stb_SOURCE_DIR}"
)

target_compile_features(StageOn PUBLIC cxx_std_20)

target_compile_definitions(StageOn
    PUBLIC
        JUCE_WEB_BROWSER=1
        JUCE_USE_CURL=0
        JUCE_USE_FLAC=1
        JUCE_USE_OGGVORBIS=1
        JUCE_USE_MP3AUDIOFORMAT=1
        NORD_HAS_STB_VORBIS=1
        JUCE_VST3_CAN_REPLACE_VST2=0
        JUCE_PLUGINHOST_VST3=1
        JUCE_DISPLAY_SPLASH_SCREEN=0
)

if(APPLE)
    target_compile_definitions(StageOn
        PUBLIC
            JUCE_PLUGINHOST_AU=1
    )
endif()

if(WIN32)
    set(STAGEON_ASIO_SDK_DIR "" CACHE PATH "Path to Steinberg ASIO SDK directory (containing common/iasiodrv.h)")
    set(STAGEON_ASIO_COMMON_DIR "")

    if(STAGEON_ASIO_SDK_DIR AND EXISTS "${STAGEON_ASIO_SDK_DIR}")
        file(GLOB_RECURSE STAGEON_ASIO_FOUND "${STAGEON_ASIO_SDK_DIR}/*iasiodrv.h")
        if(STAGEON_ASIO_FOUND)
            list(GET STAGEON_ASIO_FOUND 0 STAGEON_ASIO_HEADER)
            get_filename_component(STAGEON_ASIO_COMMON_DIR "${STAGEON_ASIO_HEADER}" DIRECTORY)
        endif()
    endif()

    if(NOT STAGEON_ASIO_COMMON_DIR AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/packages/asiosdk")
        file(GLOB_RECURSE STAGEON_ASIO_FOUND "${CMAKE_CURRENT_SOURCE_DIR}/packages/asiosdk/*iasiodrv.h")
        if(STAGEON_ASIO_FOUND)
            list(GET STAGEON_ASIO_FOUND 0 STAGEON_ASIO_HEADER)
            get_filename_component(STAGEON_ASIO_COMMON_DIR "${STAGEON_ASIO_HEADER}" DIRECTORY)
        endif()
    endif()

    if(NOT STAGEON_ASIO_COMMON_DIR)
        FetchContent_Declare(
            asiosdk
            GIT_REPOSITORY https://github.com/audiosdk/asio.git
            GIT_TAG main
            GIT_SHALLOW TRUE
        )
        FetchContent_MakeAvailable(asiosdk)
        if(EXISTS "${asiosdk_SOURCE_DIR}")
            file(GLOB_RECURSE STAGEON_ASIO_FOUND "${asiosdk_SOURCE_DIR}/*iasiodrv.h")
            if(STAGEON_ASIO_FOUND)
                list(GET STAGEON_ASIO_FOUND 0 STAGEON_ASIO_HEADER)
                get_filename_component(STAGEON_ASIO_COMMON_DIR "${STAGEON_ASIO_HEADER}" DIRECTORY)
            endif()
        endif()
    endif()

    target_compile_definitions(StageOn
        PUBLIC
            JUCE_USE_WIN_WEBVIEW2=1
            JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1
            JUCE_WASAPI=1
            JUCE_DIRECTSOUND=1
    )

    if(DEFINED JUCE_WEBVIEW2_PACKAGE_LOCATION AND EXISTS "${JUCE_WEBVIEW2_PACKAGE_LOCATION}/Microsoft.Web.WebView2/build/native/include/WebView2.h")
        target_include_directories(StageOn PRIVATE "${JUCE_WEBVIEW2_PACKAGE_LOCATION}/Microsoft.Web.WebView2/build/native/include")
        target_compile_definitions(StageOn PRIVATE STAGEON_HAS_WEBVIEW2_HEADER=1)
    endif()

    if(STAGEON_ASIO_COMMON_DIR)
        message(STATUS "StageOn: Enabling native ASIO / ASIO4ALL support using headers at ${STAGEON_ASIO_COMMON_DIR}")
        target_compile_definitions(StageOn PUBLIC JUCE_ASIO=1)
        target_include_directories(StageOn PUBLIC "${STAGEON_ASIO_COMMON_DIR}")
    else()
        message(WARNING "StageOn: ASIO SDK (iasiodrv.h) not found; building Windows targets without JUCE_ASIO.")
    endif()
endif()

target_link_libraries(StageOn
    PRIVATE
        StageOnWebUI
        juce::juce_audio_basics
        juce::juce_audio_devices
        juce::juce_audio_formats
        juce::juce_audio_plugin_client
        juce::juce_audio_processors
        juce::juce_audio_utils
        juce::juce_core
        juce::juce_data_structures
        juce::juce_dsp
        juce::juce_events
        juce::juce_graphics
        juce::juce_gui_basics
        juce::juce_gui_extra
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_warning_flags
)

if(TARGET StageOn_Standalone)
    target_sources(StageOn_Standalone PRIVATE Source/StandaloneAudioBridge.cpp)
    target_compile_definitions(StageOn_Standalone PRIVATE STAGEON_HAS_STANDALONE_BRIDGE=1)
endif()
