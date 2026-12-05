
Shader "UrdewValley/Pixel Water"
{
    Properties
    {
        [PerRendererData] _MainTex ("Sprite Mask", 2D) = "white" {}
        [HideInInspector] _NormalMap ("Normal Map", 2D) = "bump" {}
        _DeepColor ("Deep", Color) = (0.149,0.267,0.322,1)
        _BaseColor ("Base", Color) = (0.173,0.302,0.349,1)
        _WaveColor ("Wave", Color) = (0.212,0.353,0.400,1)
        _HighlightColor ("Highlight", Color) = (0.282,0.424,0.455,1)
        _PixelsPerUnit ("Pixels Per Unit", Float) = 16
        _AnimationFps ("Animation Frames Per Second", Float) = 12
        _WaveSpeed ("Wave Speed", Float) = 0.16
        _WaveScale ("Wave Scale", Float) = 1.5
        _CausticIntensity ("Caustic Intensity", Float) = 0.1
        _CausticScale ("Caustic Scale", Float) = 2
        _FlowDirection ("Flow Direction", Vector) = (1,0.25,0,0)
        [HideInInspector] _ShorelineDistances ("Shoreline Distances", 2DArray) = "" {}
        [HideInInspector] _ShorelinePages ("Shoreline Pages", 2D) = "black" {}
        [HideInInspector] _ShorelineLayout ("Shoreline Layout", Vector) = (0,0,1,1)
        [HideInInspector] _ShorelineRange ("Shoreline Range", Vector) = (128,32,0,0)
        _ShorelineEffects ("Shoreline, Foam, Waves, Shallows", Vector) = (0,1,1,0)
        _Foam ("Foam Width, Coverage, Speed", Vector) = (1.5,0.3,0.4,0)
        _ShoreWaves ("Shore Wave Frequency, Width, Speed, Shallow Width", Vector) = (0.0833333,1,1.5,3)
        _Depth ("Depth Enabled, Start Pixels, Blend Pixels", Vector) = (0,6,4,0)
        _DepthShape ("Depth Steps, Wobble Pixels, Wobble Scale", Vector) = (2,2,12,0)
        _DepthMotion ("Depth Motion Pixels, Period", Vector) = (0.75,5,0,0)
        _StillWater ("Still Water Enabled, Reserved, Reserved, Wind Patch Strength", Vector) = (0,1.5,6,0.6)
        _WindPatches ("Wind Patch Scale, Speed, Direction XY", Vector) = (48,4,1,0)
        _Current ("Current Enabled, Speed, Strength", Vector) = (0,0.3,1,0)
        [HideInInspector] _FlowMap ("Optional Flow Map", 2D) = "black" {}
        [HideInInspector] _FlowMapEnabled ("Flow Map Enabled", Float) = 0
        [HideInInspector] _FlowMapWorldRect ("Flow Map World Origin and Size", Vector) = (0,0,16,16)
        _SurfaceHighlights ("Surface Highlights Enabled, Visible Fraction, Density, Speed", Vector) = (0,0.25,0.2,0.15)
        _SurfaceHighlightShape ("Surface Highlight Scale, Stretch X, Stretch Y", Vector) = (1,4,1,0)
        _ObjectReflections ("Object Reflections Enabled, Opacity, Ripple Pixels, Speed", Vector) = (0,0.35,1,0.5)
        _Interaction ("Ripples, Rain Splashes, Contact Foam", Vector) = (0,0,0,0)
        _Swell ("Swell Enabled, Wavelength Pixels, Speed Pixels, Crest Pixels", Vector) = (0,28,6,1)
        _SwellShape ("Swell Direction XY, Breakup, Cross Train", Vector) = (0,1,0.45,0.35)
        _Surf ("Shoal Pixels, Surf Pixels, Wash Pixels, Meander", Vector) = (20,6,4,0.5)
        _SmoothFades ("Smooth Fades", Float) = 0
        _SwellLook ("Swell Ripple, Shading, Stretch Pixels", Vector) = (0.5,0.35,16,0)
    }
    SubShader
    {
        Tags { "Queue"="Transparent" "RenderType"="Transparent" "RenderPipeline"="UniversalPipeline" "CanUseSpriteAtlas"="True" }
        Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
        Cull Off
        ZWrite Off

        HLSLINCLUDE
        #include "Packages/com.unity.render-pipelines.universal/Shaders/2D/Include/Core2D.hlsl"
        CBUFFER_START(UnityPerMaterial)
            half4 _DeepColor, _BaseColor, _WaveColor, _HighlightColor;
            float _PixelsPerUnit, _AnimationFps, _WaveSpeed, _WaveScale, _CausticIntensity, _CausticScale;
            float4 _FlowDirection;
            float4 _ShorelineLayout, _ShorelineRange, _ShorelineEffects, _Foam, _ShoreWaves, _Depth, _DepthShape, _DepthMotion, _StillWater, _WindPatches;
            float4 _Current, _SurfaceHighlights, _SurfaceHighlightShape;
            float _FlowMapEnabled;
            float4 _FlowMapWorldRect;
            float4 _ObjectReflections;
            float4 _Interaction;
            float4 _Swell, _SwellShape, _Surf, _SwellLook;
            float _SmoothFades;
            float4x4 _WaterWorldToLocal;
        CBUFFER_END
        ENDHLSL

        Pass
        {
            Tags { "LightMode"="Universal2D" }
            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma target 3.5
            #include_with_pragmas "Packages/com.unity.render-pipelines.universal/Shaders/2D/Include/ShapeLightShared.hlsl"
            #pragma multi_compile_instancing
            #include "Packages/com.unity.render-pipelines.universal/Shaders/2D/Include/CombinedShapeLightShared.hlsl"
            #define PIXEL_WATER_2D_LIGHTS
            #include "PixelWaterPass.hlsl"
            ENDHLSL
        }

        Pass
        {
            // The pixel world's islands draw through the forward renderer, without 2D lights.
            Tags { "LightMode"="UniversalForward" }
            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma target 3.5
            #pragma multi_compile_instancing
            #include "PixelWaterPass.hlsl"
            ENDHLSL
        }

        Pass
        {
            Tags { "LightMode"="NormalsRendering" }
            HLSLPROGRAM
            #pragma vertex NormalsVertex
            #pragma fragment NormalsFragment
            #pragma multi_compile_instancing
            struct Attributes { COMMON_2D_NORMALS_INPUTS half4 color : COLOR; };
            struct Varyings { COMMON_2D_NORMALS_OUTPUTS half4 color : COLOR; };
            #include "Packages/com.unity.render-pipelines.universal/Shaders/2D/Include/Normals2DCommon.hlsl"

            Varyings NormalsVertex(Attributes input)
            {
                SetUpSpriteInstanceProperties();
                input.positionOS = UnityFlipSprite(input.positionOS, unity_SpriteProps.xy);
                Varyings output = CommonNormalsVertex(input);
                output.color = input.color * unity_SpriteColor;
                return output;
            }

            half4 NormalsFragment(Varyings input) : SV_Target
            {
                SetUpSpriteInstanceProperties();
                return CommonNormalsFragment(input, input.color);
            }
            ENDHLSL
        }
    }
}