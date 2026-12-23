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

if(WIN32)
    set(WEBVIEW2_VERSION "1.0.2210.55")
    set(_webview2_root "${CMAKE_BINARY_DIR}/_deps/webview2")
    set(_webview2_dir "${_webview2_root}/Microsoft.Web.WebView2.${WEBVIEW2_VERSION}")
    
    if(NOT EXISTS "${_webview2_dir}/build/native/include/WebView2.h")
        message(STATUS "Downloading Microsoft.Web.WebView2 ${WEBVIEW2_VERSION} SDK...")
        file(DOWNLOAD 
            "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/${WEBVIEW2_VERSION}" 
            "${_webview2_root}/Microsoft.Web.WebView2.${WEBVIEW2_VERSION}.nupkg"
            SHOW_PROGRESS
        )
        file(ARCHIVE_EXTRACT 
            INPUT "${_webview2_root}/Microsoft.Web.WebView2.${WEBVIEW2_VERSION}.nupkg"
            DESTINATION "${_webview2_dir}"
        )
    endif()
    
    set(JUCE_WEBVIEW2_PACKAGE_LOCATION "${_webview2_root}" CACHE PATH "WebView2 package location" FORCE)
endif()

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
        Source/StandaloneAudioHooks.h
        Source/stb_vorbis_impl.c
)

if(MSVC)
    set_source_files_properties(Source/stb_vorbis_impl.c PROPERTIES COMPILE_OPTIONS "/W0")
    target_compile_options(StageOn PRIVATE /WX-)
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
        JUCE_VST3_CAN_REPLACE_VST2=0
        JUCE_DISPLAY_SPLASH_SCREEN=0
)

if(WIN32)
    target_compile_definitions(StageOn
        PUBLIC
            JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1
    )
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
